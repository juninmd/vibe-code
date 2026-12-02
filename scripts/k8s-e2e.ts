/**
 * Cluster integration test.
 *
 * Deploys the branch image into an isolated namespace (`vibe-code-e2e`), waits
 * for it to become ready, forwards a local port and drives the running app:
 * API contract, PWA assets, gzip, a real repository clone from GitHub, the
 * doctor endpoint and the browser login -> workspace -> settings flow with
 * screenshots. The namespace is removed afterwards unless VIBE_E2E_KEEP=1.
 *
 *   VIBE_E2E_IMAGE_TAG=integration bun scripts/k8s-e2e.ts
 *
 * Needs `kubectl` on PATH with the cluster context selected and, for the
 * browser part, either a Chromium that Playwright can launch or
 * `VIBE_E2E_CDP=http://127.0.0.1:9222` (a browser started with
 * `--remote-debugging-port=9222`).
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const NAMESPACE = process.env.VIBE_E2E_NAMESPACE ?? "vibe-code-e2e";
const IMAGE_TAG = process.env.VIBE_E2E_IMAGE_TAG ?? "integration";
const REPO = process.env.VIBE_E2E_REPO ?? "https://github.com/juninmd/skills.git";
const PORT = Number(process.env.VIBE_E2E_PORT ?? 3199);
const KEEP = process.env.VIBE_E2E_KEEP === "1";
const SHOTS = process.env.VIBE_E2E_SHOTS ?? join("homologacao", "cluster");
const BASE = `http://127.0.0.1:${PORT}`;

const failures: string[] = [];
const passed: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passed.push(`${name}${detail ? ` (${detail})` : ""}`);
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function kubectl(args: string[], stdin?: string): Promise<string> {
  const proc = Bun.spawn(["kubectl", ...args], {
    stdin: stdin ? new Blob([stdin]) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`kubectl ${args.join(" ")} failed: ${err.trim()}`);
  return out;
}

async function waitForHealth(url: string, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch {
      // still starting
    }
    await Bun.sleep(2_000);
  }
  throw new Error(`server at ${url} did not become healthy`);
}

function api(key: string) {
  return async <T>(
    path: string,
    init: RequestInit = {}
  ): Promise<{ status: number; body: T | null }> => {
    const response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
    const text = await response.text();
    let body: T | null = null;
    try {
      body = text ? (JSON.parse(text) as T) : null;
    } catch {
      body = text as unknown as T;
    }
    return { status: response.status, body };
  };
}

const apiKey = process.env.VIBE_E2E_API_KEY ?? `e2e-${crypto.randomUUID()}`;
let portForward: ReturnType<typeof Bun.spawn> | null = null;

async function cleanup(): Promise<void> {
  if (portForward) portForward.kill();
  if (KEEP) {
    console.log(`[k8s-e2e] keeping namespace ${NAMESPACE} (VIBE_E2E_KEEP=1)`);
    return;
  }
  await kubectl(["delete", "namespace", NAMESPACE, "--ignore-not-found", "--wait=false"]).catch(
    () => {}
  );
}

async function main(): Promise<void> {
  console.log(`[k8s-e2e] deploying ghcr.io/juninmd/vibe-code:${IMAGE_TAG} into ${NAMESPACE}`);

  await kubectl(["create", "namespace", NAMESPACE, "--dry-run=client", "-o", "yaml"]).then((yaml) =>
    kubectl(["apply", "-f", "-"], yaml)
  );
  await kubectl([
    "create",
    "secret",
    "generic",
    "vibe-code-e2e-secret",
    "-n",
    NAMESPACE,
    `--from-literal=VIBE_CODE_API_KEY=${apiKey}`,
    "--dry-run=client",
    "-o",
    "yaml",
  ]).then((yaml) => kubectl(["apply", "-f", "-"], yaml));

  // The sandbox pulls the same private image; the registry secret lives in the
  // production namespace, so it is copied instead of duplicated by hand.
  const pullSecretSource = process.env.VIBE_E2E_PULL_SECRET_FROM ?? "vibe-code";
  try {
    const encoded = (
      await kubectl([
        "-n",
        pullSecretSource,
        "get",
        "secret",
        "ghcr-pull-secret",
        "-o",
        "jsonpath={.data.\\.dockerconfigjson}",
      ])
    ).trim();
    const dockerConfig = Buffer.from(encoded, "base64").toString("utf8");
    const yaml = await kubectl([
      "create",
      "secret",
      "generic",
      "ghcr-pull-secret",
      "-n",
      NAMESPACE,
      `--from-literal=.dockerconfigjson=${dockerConfig}`,
      "--type=kubernetes.io/dockerconfigjson",
      "--dry-run=client",
      "-o",
      "yaml",
    ]);
    await kubectl(["apply", "-f", "-"], yaml);
  } catch (error) {
    console.warn("[k8s-e2e] could not copy the registry secret:", error);
  }
  await kubectl(["-n", NAMESPACE, "apply", "-f", "infrastructure/k8s/e2e-sandbox.yaml"]);
  await kubectl([
    "-n",
    NAMESPACE,
    "set",
    "image",
    "deployment/vibe-code-e2e",
    `vibe-code=ghcr.io/juninmd/vibe-code:${IMAGE_TAG}`,
  ]);
  // The access key reaches the container through a Secret: restart so an
  // existing pod picks up a new key even when the image tag did not change.
  await kubectl(["-n", NAMESPACE, "rollout", "restart", "deployment/vibe-code-e2e"]);
  await kubectl([
    "-n",
    NAMESPACE,
    "rollout",
    "status",
    "deployment/vibe-code-e2e",
    "--timeout=300s",
  ]);

  portForward = Bun.spawn(
    ["kubectl", "-n", NAMESPACE, "port-forward", "svc/vibe-code-e2e", `${PORT}:80`],
    { stdout: "ignore", stderr: "ignore" }
  );
  await waitForHealth(BASE);

  const call = api(apiKey);

  const health = await fetch(`${BASE}/health`);
  check("GET /health", health.ok, String(health.status));

  const anonymous = await fetch(`${BASE}/api/tasks`);
  check("rejects anonymous API access", anonymous.status === 401, String(anonymous.status));

  const me = await call<{ data: { authenticated: boolean } }>("/api/auth/me");
  check("access key authenticates", me.status === 200 && me.body?.data.authenticated === true);

  const engines = await call<{ data: { name: string; available: boolean }[] }>("/api/engines");
  const engineList = engines.body?.data ?? [];
  const opencode = engineList.find((engine) => engine.name === "opencode");
  check("opencode engine registered", !!opencode, engineList.map((e) => e.name).join(","));

  const doctor = await call<{
    data: { generation: string | null; checks: { id: string; status: string }[] };
  }>("/api/engines/opencode/doctor");
  const binary = doctor.body?.data.checks.find((item) => item.id === "binary");
  check(
    "opencode doctor reports the CLI",
    doctor.status === 200 && !!binary,
    `${doctor.body?.data.generation ?? "?"} / ${binary?.status ?? "?"}`
  );

  const existing = await call<{ data: { id: string; url: string; status: string }[] }>(
    "/api/repos"
  );
  let repoId = existing.body?.data.find((repo) => repo.url === REPO)?.id;
  if (!repoId) {
    const repoCreate = await call<{ data: { id: string; status: string } }>("/api/repos", {
      method: "POST",
      body: JSON.stringify({ url: REPO }),
    });
    check("POST /api/repos accepted", repoCreate.status < 300, String(repoCreate.status));
    repoId = repoCreate.body?.data.id;
  } else {
    check("repository already registered by a previous run", true);
  }
  let repoStatus = "";
  if (repoId) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const repo = await call<{ data: { status: string } }>(`/api/repos/${repoId}`);
      repoStatus = repo.body?.data.status ?? "";
      if (repoStatus === "ready" || repoStatus === "error") break;
      await Bun.sleep(2_000);
    }
  }
  check("repository cloned inside the cluster", repoStatus === "ready", repoStatus || "no repo");

  const task = await call<{ data: { id: string } }>("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      repoId,
      title: "Cluster integration smoke",
      description: "Cluster integration smoke",
      engine: "opencode",
      tags: ["manual", "remote-session"],
    }),
  });
  check("POST /api/tasks creates a session", task.status < 300, String(task.status));

  const push = await call<{ data: { enabled: boolean; publicKey: string } }>("/api/push/config");
  check(
    "GET /api/push/config returns a VAPID key",
    push.status === 200 && (push.body?.data.publicKey.length ?? 0) > 80
  );

  const manifest = await fetch(`${BASE}/manifest.webmanifest`);
  const manifestBody = (await manifest.json()) as { name?: string; screenshots?: unknown[] };
  check(
    "PWA manifest is served",
    manifest.ok && manifestBody.name === "Vibe Code" && (manifestBody.screenshots?.length ?? 0) > 0
  );

  const sw = await fetch(`${BASE}/sw.js`);
  const swBody = await sw.text();
  check("service worker serves push handling", sw.ok && swBody.includes('addEventListener("push"'));

  const html = await (await fetch(`${BASE}/`)).text();
  const script = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1];
  if (script) {
    const gz = await fetch(`${BASE}${script}`, { headers: { "Accept-Encoding": "gzip" } });
    await gz.arrayBuffer();
    const encoding = gz.headers.get("content-encoding");
    check("assets are gzipped", encoding === "gzip", String(encoding));
    // curl reports the bytes actually transferred; fetch would decompress them.
    const measure = (accept: string) => {
      const result = Bun.spawnSync([
        "curl",
        "-sS",
        "-o",
        process.platform === "win32" ? "NUL" : "/dev/null",
        "-H",
        `Accept-Encoding: ${accept}`,
        "-w",
        "%{size_download}",
        `${BASE}${script}`,
      ]);
      const value = Number(result.stdout.toString().trim());
      return Number.isFinite(value) ? value : 0;
    };
    try {
      const rawBytes = measure("identity");
      const gzBytes = measure("gzip");
      check(
        "gzip shrinks the entry chunk",
        rawBytes > 0 && gzBytes > 0 && gzBytes < rawBytes,
        `${rawBytes} -> ${gzBytes}`
      );
    } catch {
      console.log("SKIP  gzip size (curl not available)");
    }
  }

  await mkdir(SHOTS, { recursive: true });
  // Playwright's CDP client does not work from Bun's WebSocket implementation,
  // so the browser half runs under Node, which is also what CI uses.
  const browserRun = Bun.spawn([process.env.VIBE_E2E_NODE ?? "node", "scripts/k8s-browser.mjs"], {
    env: {
      ...process.env,
      VIBE_E2E_BASE: BASE,
      VIBE_E2E_API_KEY: apiKey,
      VIBE_E2E_SHOTS: SHOTS,
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  const browserCode = await browserRun.exited;
  check("browser flows (login, settings)", browserCode === 0, `exit ${browserCode}`);

  console.log(`\n[k8s-e2e] ${passed.length} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  - ${failure}`);
  }
}

try {
  await main();
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error("[k8s-e2e] aborted:", error);
} finally {
  await cleanup();
  await rm(join("homologacao", "cluster", ".tmp"), { recursive: true, force: true }).catch(
    () => {}
  );
}

if (failures.length > 0) process.exit(1);
