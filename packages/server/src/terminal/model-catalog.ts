import { realpath } from "node:fs/promises";
import type { HarnessModel } from "@vibe-code/shared";
import { resolveOpencodeBinary } from "../agents/engines/opencode";
import {
  getOpenCodeProviderSettings,
  LITELLM_PROVIDER_ID,
  openCodeProviderLaunch,
} from "../agents/opencode-providers";
import type { EngineRegistry } from "../agents/registry";
import { killProcessTree } from "../utils/process-tree";
import { readManagedState, writeManagedState } from "./managed-state";

export async function harnessCli(
  argv: string[],
  cwd?: string,
  env?: Record<string, string>
): Promise<string> {
  const process = Bun.spawn(argv, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    ...(env ? { env: { ...globalThis.process.env, ...env } } : {}),
  });
  const timer = setTimeout(() => void killProcessTree(process.pid), 20_000);
  try {
    const [out, , code] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited,
    ]);
    if (code !== 0) throw new Error("Não foi possível consultar o harness instalado.");
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export async function openCodeV2(): Promise<boolean> {
  // The CLI colors its banner when FORCE_COLOR is set, splitting "v" from "2.".
  const version = Bun.stripANSI(await harnessCli([resolveOpencodeBinary(), "--version"]));
  return /(?:^|\s)v?2\./.test(version);
}

export function parseOpenCodeCatalog(raw: string): HarnessModel[] {
  const response = JSON.parse(raw) as {
    data?: {
      providerID: string;
      modelID?: string;
      id: string;
      name?: string;
      variants?: { id: string }[];
    }[];
  };
  if (!Array.isArray(response.data)) throw new Error("Catálogo de modelos inválido.");
  const models = new Map<string, HarnessModel>();
  for (const model of response.data) {
    const id = `${model.providerID}/${model.modelID ?? model.id}`;
    if (models.has(id)) continue;
    models.set(id, {
      id,
      name: model.name || id,
      efforts: (model.variants ?? []).map((variant) => variant.id),
    });
  }
  return [...models.values()];
}

/**
 * `opencode models` prints one `provider/model` per line in both CLI generations.
 * It is the fallback for `/api/model`, which can answer with an empty catalog
 * while the background server is still loading providers.
 */
export function parseOpenCodeModelList(raw: string): HarnessModel[] {
  const models = new Map<string, HarnessModel>();
  for (const line of raw.split(/\r?\n/)) {
    const id = line.trim();
    if (!id.includes("/") || /\s/.test(id)) continue;
    if (!models.has(id)) models.set(id, { id, name: id, efforts: [] });
  }
  return [...models.values()];
}

const CATALOG_RETRY_MS = 300;

/**
 * `/api/model` is served by the OpenCode background server, which may answer
 * before its providers (OpenCode Go, LiteLLM, `opencode auth login`) are
 * loaded. A single empty answer used to leave the model picker empty, so retry
 * once and then fall back to the CLI list instead of returning nothing.
 */
async function openCodeV2Catalog(env: Record<string, string>): Promise<HarnessModel[]> {
  const binary = resolveOpencodeBinary();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const models = parseOpenCodeCatalog(
        await harnessCli([binary, "api", "get", "/api/model"], undefined, env)
      );
      if (models.length > 0) return models;
    } catch {
      // Older servers may not expose the route; the CLI list below still works.
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, CATALOG_RETRY_MS));
  }
  try {
    return parseOpenCodeModelList(await harnessCli([binary, "models"], undefined, env));
  } catch {
    return [];
  }
}

export function parseClaudeCatalog(help: string, overrides: string[] = []): HarnessModel[] {
  const modelFlag =
    help
      .split(/\r?\n(?= {2}(?:--|-\w))/)
      .find((section) => section.trimStart().startsWith("--model ")) ?? "";
  const aliases = Array.from(modelFlag.matchAll(/['"]([\w.-]+)['"]/g), (match) => match[1]);
  const efforts =
    help
      .match(/--effort[^\n]*\n?\s*\(([^)]+)\)/)?.[1]
      .split(",")
      .map((value) => value.trim()) ?? [];
  return [...new Set([...aliases, ...overrides].filter(Boolean))].map((id) => ({
    id,
    name: id,
    efforts,
  }));
}

export async function harnessModels(
  name: string,
  registry: EngineRegistry,
  options: { goApiKey?: string } = {}
): Promise<HarnessModel[]> {
  if (name === "opencode") {
    // Same providers as the runs: OpenCode Go key + LiteLLM gateway models.
    const settings =
      options.goApiKey !== undefined
        ? { ...getOpenCodeProviderSettings(), goApiKey: options.goApiKey }
        : undefined;
    const providers = await openCodeProviderLaunch({ discoverModels: true }, settings).catch(
      () => null
    );
    const env = providers?.env ?? {};
    const catalog = await (async () => {
      if (await openCodeV2()) return openCodeV2Catalog(env);
      // V1 verbose output consists of a model id followed by a JSON block.
      const verbose = await harnessCli(
        [resolveOpencodeBinary(), "models", "--verbose"],
        undefined,
        env
      );
      const models: HarnessModel[] = [];
      for (const match of verbose.matchAll(/^([^\s{}]+\/[^\s{}]+)\r?\n(\{[\s\S]*?^\})/gm)) {
        const model = JSON.parse(match[2]) as {
          name?: string;
          variants?: Record<string, unknown>;
        };
        models.push({
          id: match[1],
          name: model.name ?? match[1],
          efforts: Object.keys(model.variants ?? {}),
        });
      }
      return models;
    })();
    if (catalog.length === 0) return catalog;
    // Without a LiteLLM key the overlay does not declare the provider and the
    // run fails with "gateway has no API key"; do not offer those models.
    const declared = providers?.config.provider as Record<string, unknown> | undefined;
    return declared?.[LITELLM_PROVIDER_ID]
      ? catalog
      : catalog.filter((model) => !model.id.startsWith(`${LITELLM_PROVIDER_ID}/`));
  }
  if (name === "claude-code") {
    const help = await harnessCli(["claude", "--help"]);
    return parseClaudeCatalog(
      help,
      (process.env.VIBE_CLAUDE_CODE_MODELS ?? "").split(",").map((value) => value.trim())
    );
  }
  return (await registry.listModels(name)).map((id) => ({ id, name: id, efforts: [] }));
}

export function modelReference(model: string, effort?: string) {
  const separator = model.indexOf("/");
  if (separator < 1) throw new Error("Selecione um modelo com provider/model.");
  return {
    providerID: model.slice(0, separator),
    id: model.slice(separator + 1).split("#")[0],
    ...(effort || model.split("#")[1] ? { variant: effort || model.split("#")[1] } : {}),
  };
}

export async function verifySessionWorkspace(cwd: string, location?: { directory?: string }) {
  if (!location?.directory) throw new Error("OpenCode não informou o workspace da sessão.");
  const [expected, actual] = await Promise.all([realpath(cwd), realpath(location.directory)]);
  const normalize = (path: string) => (process.platform === "win32" ? path.toLowerCase() : path);
  if (normalize(expected) !== normalize(actual))
    throw new Error("A sessão OpenCode registrada pertence a outro workspace.");
}

/** Persist the exact V2 conversation owned by this workspace; changing effort updates that session. */
export async function prepareOpenCodeSession(
  cwd: string,
  title: string,
  model?: string | null,
  effort?: string,
  run = harnessCli,
  previousId?: string
): Promise<{ id: string; resumed: boolean }> {
  const marker = await readManagedState(cwd, "opencode-session.json");
  let id = marker ? (JSON.parse(marker) as { id?: string }).id : undefined;
  id ??= previousId;
  if (id && !/^[\w-]+$/.test(id)) throw new Error("Identificador da sessão OpenCode inválido.");
  const reference = model ? modelReference(model, effort) : undefined;
  const binary = resolveOpencodeBinary();
  if (id) {
    const session = JSON.parse(await run([binary, "api", "get", `/api/session/${id}`], cwd)) as {
      data?: { location?: { directory?: string } };
    };
    await verifySessionWorkspace(cwd, session.data?.location);
    if (reference)
      await run(
        [
          binary,
          "api",
          "post",
          `/api/session/${id}/model`,
          "--data",
          JSON.stringify({ model: reference }),
        ],
        cwd
      );
    await writeManagedState(cwd, "opencode-session.json", JSON.stringify({ id }));
    return { id, resumed: true };
  }
  const response = JSON.parse(
    await run(
      [
        binary,
        "api",
        "post",
        "/api/session",
        "--data",
        JSON.stringify({
          title,
          location: { directory: cwd },
          ...(reference ? { model: reference } : {}),
        }),
      ],
      cwd
    )
  ) as { data?: { id?: string; location?: { directory?: string } } };
  if (!response.data?.id) throw new Error("OpenCode não retornou a sessão criada.");
  await verifySessionWorkspace(cwd, response.data.location);
  await writeManagedState(cwd, "opencode-session.json", JSON.stringify({ id: response.data.id }));
  return { id: response.data.id, resumed: false };
}
