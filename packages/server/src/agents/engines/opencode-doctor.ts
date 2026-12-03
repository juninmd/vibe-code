/**
 * OpenCode readiness report.
 *
 * One request answers "why can this server not run an OpenCode turn right now?":
 * is the CLI installed and which generation is it, which transport will a turn
 * use, is there a subscription key or a logged-in auth store, and what does the
 * model catalog actually contain. It never returns key material, only booleans
 * and counts, so it is safe to render in Settings.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EngineDoctorCheck, EngineDoctorReport, HarnessModel } from "@vibe-code/shared";
import {
  getOpenCodeProviderSettings,
  LITELLM_PROVIDER_ID,
  OPENCODE_GO_PROVIDER_ID,
} from "../opencode-providers";
import {
  OpenCodeProbeError,
  type ProbedOpenCode,
  probeOpenCodeBinary,
} from "./opencode-serve/probe";

export interface DoctorFacts {
  binary: string;
  transport: "serve" | "cli";
  poolEnabled: boolean;
  /** A key for the OpenCode Go subscription, from the account, settings or env. */
  goKeyConfigured: boolean;
  litellmKeyConfigured: boolean;
  customProviderCount: number;
  /** Provider ids found in the CLI's own auth store (`auth login`). */
  authProviders: string[];
  probed: ProbedOpenCode | null;
  probeError: { code: string; message: string } | null;
  models: HarnessModel[];
}

const AUTH_STORE_FILES = (env: NodeJS.ProcessEnv): string[] => {
  const roots = [
    env.XDG_DATA_HOME ? join(env.XDG_DATA_HOME, "opencode") : null,
    join(homedir(), ".local", "share", "opencode"),
    env.APPDATA ? join(env.APPDATA, "opencode") : null,
  ].filter((root): root is string => !!root);
  return roots.map((root) => join(root, "auth.json"));
};

/** Provider ids present in the CLI auth store; values (tokens) are never returned. */
export function readAuthProviders(env: NodeJS.ProcessEnv = process.env): string[] {
  for (const file of AUTH_STORE_FILES(env)) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      return Object.keys(parsed).sort();
    } catch {
      return [];
    }
  }
  return [];
}

function check(
  id: EngineDoctorCheck["id"],
  status: EngineDoctorCheck["status"],
  title: string,
  detail: string,
  hint?: string
): EngineDoctorCheck {
  return { id, status, title, detail, ...(hint ? { hint } : {}) };
}

export function buildOpenCodeDoctorReport(
  facts: DoctorFacts,
  now: Date = new Date()
): EngineDoctorReport {
  const checks: EngineDoctorCheck[] = [];

  if (facts.probed) {
    checks.push(
      check(
        "binary",
        "ok",
        "CLI instalada",
        `OpenCode ${facts.probed.version} (${facts.probed.generation}) em ${facts.binary}.`
      )
    );
  } else {
    const missing = facts.probeError?.code === "not_installed";
    checks.push(
      check(
        "binary",
        "error",
        "CLI indisponível",
        facts.probeError?.message ?? "Não foi possível executar o binário do OpenCode.",
        missing
          ? "Instale com `npm i -g opencode-ai` (ou `bun i -g opencode-ai`) e reinicie o servidor."
          : "Confira o binário no PATH e permissões de execução."
      )
    );
  }

  checks.push(
    facts.transport === "cli"
      ? check(
          "transport",
          "warn",
          "Transporte CLI",
          "`VIBE_OPENCODE_TRANSPORT=cli` desativa serve, streaming e aprovações.",
          "Remova a variável para voltar ao transporte serve."
        )
      : facts.probed?.generation === "v2"
        ? check(
            "transport",
            "warn",
            "Transporte CLI (OpenCode 2.x)",
            "O protocolo 2.x mudou para `/api` com outro envelope de eventos; o transporte serve fala 1.x, então os turnos usam `opencode run`.",
            "Streaming, `/compact` e aprovações por permissão exigem uma CLI 1.x."
          )
        : check(
            "transport",
            "ok",
            "Transporte serve",
            facts.poolEnabled
              ? "Um `opencode serve` por worktree, reaproveitado entre turnos."
              : "Um `opencode serve` por turno (`VIBE_OPENCODE_SERVE_POOL=off`)."
          )
  );

  const authSources: string[] = [];
  if (facts.goKeyConfigured) authSources.push("chave OpenCode Go da conta");
  if (facts.authProviders.length > 0)
    authSources.push(`auth login (${facts.authProviders.join(", ")})`);
  if (facts.litellmKeyConfigured) authSources.push("gateway LiteLLM");
  if (facts.customProviderCount > 0)
    authSources.push(`${facts.customProviderCount} provedor(es) customizado(s)`);
  // The CLI may keep its credentials in its own database instead of auth.json
  // (OpenCode 2 does). A catalog with a non-default provider is proof that the
  // harness is authenticated, even when no source file was readable.
  const authenticatedCatalog = facts.models.filter(
    (model) => (model.id.split("/")[0] ?? "") !== "opencode"
  ).length;
  if (authSources.length === 0 && authenticatedCatalog > 0)
    authSources.push(`catálogo autenticado (${authenticatedCatalog} modelos de provedor)`);

  checks.push(
    authSources.length > 0
      ? check("auth", "ok", "Credenciais presentes", `Fontes: ${authSources.join("; ")}.`)
      : check(
          "auth",
          "warn",
          "Nenhuma credencial",
          "Sem chave Go, auth login, LiteLLM ou provedor customizado, os turnos falham com 401/402.",
          "Abra Settings → Modelos e salve a chave do OpenCode Go (assinatura) ou faça `opencode auth login` no servidor."
        )
  );

  // The gateway is on by default; without a key it simply is not offered, which
  // is not a fault. Only report it once the operator configured a key.
  if (facts.litellmKeyConfigured) {
    checks.push(check("gateway", "ok", "LiteLLM configurado", "Modelos `litellm/*` disponíveis."));
  }

  const byProvider = new Map<string, number>();
  for (const model of facts.models) {
    const provider = model.id.split("/")[0] ?? "?";
    byProvider.set(provider, (byProvider.get(provider) ?? 0) + 1);
  }
  const goModels = byProvider.get(OPENCODE_GO_PROVIDER_ID) ?? 0;
  const gatewayModels = byProvider.get(LITELLM_PROVIDER_ID) ?? 0;
  const summary = [...byProvider.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([provider, count]) => `${provider}: ${count}`)
    .join(" · ");

  checks.push(
    facts.models.length > 0
      ? check(
          "catalog",
          "ok",
          "Catálogo de modelos",
          `${facts.models.length} modelos${goModels > 0 ? `, ${goModels} da assinatura Go` : ""}${
            gatewayModels > 0 ? `, ${gatewayModels} do gateway` : ""
          }. ${summary}`
        )
      : check(
          "catalog",
          "error",
          "Catálogo vazio",
          "O harness respondeu sem modelos; o seletor do compositor fica vazio.",
          "Verifique a chave/assinatura e recarregue o catálogo no seletor de modelo."
        )
  );

  return {
    engine: "opencode",
    checkedAt: now.toISOString(),
    version: facts.probed?.version ?? null,
    generation: facts.probed?.generation ?? null,
    checks,
  };
}

export interface DoctorDeps {
  binary: string;
  listModels: (options: { goApiKey?: string }) => Promise<HarnessModel[]>;
  goApiKey?: string;
  env?: NodeJS.ProcessEnv;
  probe?: (binary: string) => Promise<ProbedOpenCode>;
}

const PROBE_TTL_MS = 60_000;
const probeCache = new Map<
  string,
  { at: number; value: ProbedOpenCode | null; error: DoctorFacts["probeError"] }
>();

/**
 * `opencode --version` starts the whole CLI and takes seconds on a cold start;
 * the settings card asks for the report on every visit. The answer changes only
 * when the binary does, so cache it briefly (failures included).
 */
export async function probeCached(
  binary: string,
  now: number = Date.now()
): Promise<ProbedOpenCode> {
  const hit = probeCache.get(binary);
  if (hit && now - hit.at < PROBE_TTL_MS) {
    if (hit.value) return hit.value;
    throw new OpenCodeProbeError(
      (hit.error?.code as OpenCodeProbeError["code"]) ?? "exec_failed",
      hit.error?.message ?? "OpenCode probe failed"
    );
  }
  try {
    const value = await probeOpenCodeBinary(binary);
    probeCache.set(binary, { at: now, value, error: null });
    return value;
  } catch (error) {
    const failure =
      error instanceof OpenCodeProbeError
        ? { code: error.code, message: error.message }
        : {
            code: "exec_failed",
            message: error instanceof Error ? error.message : String(error),
          };
    probeCache.set(binary, { at: now, value: null, error: failure });
    throw error;
  }
}

/** Test seam: forget probed binaries. */
export function resetDoctorProbeCache(): void {
  probeCache.clear();
}

export async function inspectOpenCode(deps: DoctorDeps): Promise<EngineDoctorReport> {
  const env = deps.env ?? process.env;
  const settings = getOpenCodeProviderSettings();
  const probe = deps.probe ?? probeCached;

  let probed: ProbedOpenCode | null = null;
  let probeError: DoctorFacts["probeError"] = null;
  let models: HarnessModel[] = [];
  await Promise.all([
    probe(deps.binary).then(
      (value) => {
        probed = value;
      },
      (error: unknown) => {
        probeError =
          error instanceof OpenCodeProbeError
            ? { code: error.code, message: error.message }
            : {
                code: "exec_failed",
                message: error instanceof Error ? error.message : String(error),
              };
      }
    ),
    deps.listModels({ goApiKey: deps.goApiKey }).then(
      (value) => {
        models = value;
      },
      () => {
        models = [];
      }
    ),
  ]);

  return buildOpenCodeDoctorReport({
    binary: deps.binary,
    transport: env.VIBE_OPENCODE_TRANSPORT === "cli" ? "cli" : "serve",
    poolEnabled: env.VIBE_OPENCODE_SERVE_POOL !== "off",
    goKeyConfigured: !!(deps.goApiKey || settings.goApiKey),
    litellmKeyConfigured: !!settings.litellm.apiKey,
    customProviderCount: settings.custom.length,
    authProviders: readAuthProviders(env),
    probed,
    probeError,
    models,
  });
}
