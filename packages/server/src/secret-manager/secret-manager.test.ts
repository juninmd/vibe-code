import { describe, expect, it } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../db";
import { createOnboardingRouter } from "../integrations/onboarding";
import { mcpConnectionStatus, resolveMcpServers } from "../mcp/default-servers";
import { createSecretManagerClient } from "./client.mjs";

const SECRET_VALUE = "ghp_supersecretvalue123";

function serviceAccountEnv() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const file = join(mkdtempSync(join(tmpdir(), "sm-")), "sa.json");
  writeFileSync(
    file,
    JSON.stringify({
      type: "service_account",
      client_email: "agent@proj.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    })
  );
  return { GOOGLE_APPLICATION_CREDENTIALS: file };
}

/** Fake Google: token endpoint plus a Secret Manager holding one secret. */
function fakeGoogle() {
  const calls: { method: string; url: string; auth?: string; body?: unknown }[] = [];
  const store = new Map<string, string>([["vibe-code-github-token", SECRET_VALUE]]);
  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const auth = new Headers(init.headers).get("authorization") ?? undefined;
    const body =
      typeof init.body === "string" && !url.includes("oauth2") ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, auth, body });
    const json = (data: unknown, status = 200) => Response.json(data, { status });
    if (url.includes("oauth2.googleapis.com"))
      return json({ access_token: "tok", expires_in: 3600 });
    const name = url.match(/secrets\/([\w-]+)/)?.[1] ?? "";
    if (url.includes(":access")) {
      return store.has(name)
        ? json({ payload: { data: Buffer.from(store.get(name) as string).toString("base64") } })
        : json({ error: { message: "not found" } }, 404);
    }
    if (url.includes(":addVersion")) {
      store.set(name, Buffer.from(body.payload.data, "base64").toString());
      return json({ name: `projects/p/secrets/${name}/versions/1` });
    }
    if (method === "POST") return json({}); // create secret
    return json({ secrets: [...store.keys()].map((n) => ({ name: `projects/p/secrets/${n}` })) });
  }) as typeof fetch;
  return { fetchImpl, calls, store };
}

describe("Secret Manager client", () => {
  it("signs a service-account JWT, lists names without values and reads a version", async () => {
    const { fetchImpl, calls } = fakeGoogle();
    const client = createSecretManagerClient({ env: serviceAccountEnv(), fetchImpl });
    const listed = await client.list("my-project-1");
    expect(JSON.stringify(listed)).not.toContain(SECRET_VALUE);
    expect(listed.secrets[0]?.name).toBe("vibe-code-github-token");
    expect(await client.access("my-project-1", "vibe-code-github-token")).toBe(SECRET_VALUE);
    expect(calls.find((c) => c.url.includes("secretmanager"))?.auth).toBe("Bearer tok");
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(1); // token cached
  });

  it("rejects ids that could escape the request path", async () => {
    const client = createSecretManagerClient({
      env: serviceAccountEnv(),
      fetchImpl: fakeGoogle().fetchImpl,
    });
    await expect(client.access("my-project-1", "../other")).rejects.toThrow("Invalid secret name");
    await expect(client.list("bad/project")).rejects.toThrow("Invalid Google Cloud project id");
    await expect(client.access("my-project-1", "ok", "../1")).rejects.toThrow(
      "Invalid secret version"
    );
  });

  it("creates a secret and adds a version", async () => {
    const { fetchImpl, store } = fakeGoogle();
    const client = createSecretManagerClient({ env: serviceAccountEnv(), fetchImpl });
    await client.create("my-project-1", "vibe-code-openai-api-key", "sk-openai-123456");
    expect(store.get("vibe-code-openai-api-key")).toBe("sk-openai-123456");
  });
});

describe("Secret Manager default MCP", () => {
  it("stays off until a project is configured, then runs the pinned script", async () => {
    const db = createDb(":memory:");
    const env = serviceAccountEnv();
    expect(
      (await resolveMcpServers(db.settings, { env, which: () => null })).secretmanager
    ).toBeUndefined();
    db.settings.set("gcp_secret_manager_project", "my-project-1");
    const server = (await resolveMcpServers(db.settings, { env, which: () => null }))
      .secretmanager as {
      command: string[];
      environment: Record<string, string>;
    };
    expect(server.command[1]).toEndWith("secret-manager-mcp.mjs");
    expect(server.environment.GOOGLE_CLOUD_PROJECT).toBe("my-project-1");
    const status = mcpConnectionStatus(db.settings, env).find((s) => s.id === "secretmanager");
    expect(status).toMatchObject({ connected: true, account: "my-project-1" });
    db.settings.set("mcp_default_secretmanager_enabled", "false");
    expect(
      (await resolveMcpServers(db.settings, { env, which: () => null })).secretmanager
    ).toBeUndefined();
  });

  it("speaks MCP over stdio: lists three tools and reports errors without crashing", async () => {
    const script = join(import.meta.dir, "../../scripts/secret-manager-mcp.mjs");
    const proc = Bun.spawn(["node", script], {
      stdin: "pipe",
      stdout: "pipe",
      env: { PATH: process.env.PATH, GOOGLE_CLOUD_PROJECT: "my-project-1", HOME: "/nonexistent" },
    });
    proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "secrets_read", arguments: { name: "../x" } },
      })}\n`
    );
    proc.stdin.end();
    const lines = (await new Response(proc.stdout).text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines[0].result.tools.map((t: { name: string }) => t.name)).toEqual([
      "secrets_list",
      "secrets_read",
      "secrets_create",
    ]);
    expect(lines[1].result.isError).toBe(true);
  });
});

describe("onboarding API", () => {
  function setup() {
    const db = createDb(":memory:");
    const google = fakeGoogle();
    const env = serviceAccountEnv();
    const client = createSecretManagerClient({ env, fetchImpl: google.fetchImpl });
    const app = createOnboardingRouter(db, { env, client });
    const send = (method: string, path: string, body?: unknown) =>
      app.request(`http://h${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    return { db, send, google };
  }

  it("imports existing secrets into settings and reports the rest as missing, never echoing values", async () => {
    const { db, send } = setup();
    expect((await send("PUT", "/secret-manager", { project: "BAD ID" })).status).toBe(400);
    expect((await send("PUT", "/secret-manager", { project: "my-project-1" })).status).toBe(200);
    const res = await send("POST", "/import");
    const text = await res.text();
    expect(text).not.toContain(SECRET_VALUE);
    const data = JSON.parse(text).data;
    expect(data.imported).toEqual(["github-token"]);
    expect(data.missing).toContain("anthropic-api-key");
    expect(db.settings.get("github_token")).toBe(SECRET_VALUE);
    expect(
      data.state.credentials.find((c: { id: string }) => c.id === "github-token").configured
    ).toBe(true);
  });

  it("stores a pasted credential and mirrors it to Secret Manager on request", async () => {
    const { db, send, google } = setup();
    await send("PUT", "/secret-manager", { project: "my-project-1", prefix: "team-" });
    const res = await send("PUT", "/credentials/anthropic-api-key", {
      value: "sk-ant-abcdefgh",
      saveToSecretManager: true,
    });
    expect(res.status).toBe(200);
    expect(db.settings.get("anthropic_api_key")).toBe("sk-ant-abcdefgh");
    expect(google.store.get("team-anthropic-api-key")).toBe("sk-ant-abcdefgh");
    expect((await res.text()).includes("sk-ant-abcdefgh")).toBe(false);
    expect((await send("PUT", "/credentials/nope", { value: "12345678" })).status).toBe(404);
  });

  it("refuses to save to Secret Manager before a project is set", async () => {
    const { send } = setup();
    const res = await send("PUT", "/credentials/openai-api-key", {
      value: "sk-12345678",
      saveToSecretManager: true,
    });
    expect(res.status).toBe(400);
  });
});
