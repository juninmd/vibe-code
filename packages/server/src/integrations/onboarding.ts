/**
 * /api/integrations/onboarding — first-run credential setup. Google Secret
 * Manager (ADC) can be the source: secrets named `<prefix><credential id>` are
 * imported into settings, and a pasted value can be stored back as a secret.
 * Responses carry names and status only, never a secret value.
 */
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db";
import { secretManagerProject } from "../mcp/default-servers";
import {
  createSecretManagerClient,
  credentialSource,
  isProjectId,
  type SecretManagerClient,
} from "../secret-manager/client.mjs";
import { storeGitLabPersonalToken } from "./gitlab-oauth";

type Env = Record<string, string | undefined>;
type Settings = Db["settings"];

interface CredentialSpec {
  id: string;
  label: string;
  hint: string;
  setting: string;
}

export const CREDENTIALS: CredentialSpec[] = [
  {
    id: "github-token",
    label: "GitHub",
    hint: "Token com acesso aos repositórios",
    setting: "github_token",
  },
  {
    id: "gitlab-token",
    label: "GitLab",
    hint: "Personal access token (api)",
    setting: "gitlab_token",
  },
  {
    id: "anthropic-api-key",
    label: "Anthropic",
    hint: "Chave da API Claude",
    setting: "anthropic_api_key",
  },
  { id: "openai-api-key", label: "OpenAI", hint: "Chave da API OpenAI", setting: "openai_api_key" },
  {
    id: "gemini-api-key",
    label: "Gemini",
    hint: "Chave da API Google AI",
    setting: "gemini_api_key",
  },
  {
    id: "context7-api-key",
    label: "Context7",
    hint: "Opcional: limites maiores de docs",
    setting: "context7_api_key",
  },
];

const DEFAULT_PREFIX = "vibe-code-";
const PREFIX_KEY = "gcp_secret_manager_prefix";
const configSchema = z.object({
  project: z.string().trim().refine(isProjectId, "ID de projeto Google Cloud inválido"),
  prefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{0,64}$/, "Prefixo: letras, números, _ e -")
    .default(DEFAULT_PREFIX),
});
const valueSchema = z.object({
  value: z.string().trim().min(8).max(4096),
  saveToSecretManager: z.boolean().default(false),
});

export interface OnboardingDeps {
  env?: Env;
  client?: SecretManagerClient;
}

function store(settings: Settings, spec: CredentialSpec, value: string) {
  if (spec.id === "gitlab-token") storeGitLabPersonalToken(settings, value);
  else settings.set(spec.setting, value);
}

export function createOnboardingRouter(db: Db, deps: OnboardingDeps = {}) {
  const env = deps.env ?? process.env;
  const client = deps.client ?? createSecretManagerClient({ env });
  const app = new Hono();
  const prefix = () => db.settings.get(PREFIX_KEY) ?? DEFAULT_PREFIX;
  const project = () => secretManagerProject(db.settings, env);

  const view = () => ({
    secretManager: {
      project: project() ?? null,
      prefix: prefix(),
      credentials: credentialSource(env),
    },
    credentials: CREDENTIALS.map((spec) => ({
      id: spec.id,
      label: spec.label,
      hint: spec.hint,
      configured: Boolean(db.settings.get(spec.setting)),
      secretName: `${prefix()}${spec.id}`,
    })),
  });

  const fail = (c: Context, error: unknown, status: 400 | 502 = 502) =>
    c.json(
      { error: "secret_manager", message: error instanceof Error ? error.message : "Erro" },
      status
    );

  app.get("/", (c) => c.json({ data: view() }));

  app.put("/secret-manager", async (c) => {
    const parsed = configSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.issues[0]?.message }, 400);
    }
    db.settings.set("gcp_secret_manager_project", parsed.data.project);
    db.settings.set(PREFIX_KEY, parsed.data.prefix);
    return c.json({ data: view() });
  });

  app.post("/secret-manager/test", async (c) => {
    const id = project();
    if (!id) return c.json({ error: "validation", message: "Informe o projeto primeiro." }, 400);
    try {
      const { secrets } = await client.list(id, { pageSize: 250 });
      return c.json({ data: { count: secrets.length, names: secrets.map((s) => s.name) } });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/import", async (c) => {
    const id = project();
    if (!id) return c.json({ error: "validation", message: "Informe o projeto primeiro." }, 400);
    const imported: string[] = [];
    const missing: string[] = [];
    const failed: { id: string; message: string }[] = [];
    for (const spec of CREDENTIALS) {
      try {
        const value = await client.access(id, `${prefix()}${spec.id}`);
        if (!value.trim()) throw Object.assign(new Error("empty"), { status: 404 });
        store(db.settings, spec, value.trim());
        imported.push(spec.id);
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 404) missing.push(spec.id);
        else failed.push({ id: spec.id, message: error instanceof Error ? error.message : "Erro" });
      }
    }
    return c.json({ data: { imported, missing, failed, state: view() } });
  });

  app.put("/credentials/:id", async (c) => {
    const spec = CREDENTIALS.find((item) => item.id === c.req.param("id"));
    if (!spec) return c.json({ error: "not_found" }, 404);
    const parsed = valueSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "validation", message: "Valor inválido (mínimo 8 caracteres)." }, 400);
    }
    const id = project();
    if (parsed.data.saveToSecretManager && !id) {
      return c.json({ error: "validation", message: "Configure o Secret Manager primeiro." }, 400);
    }
    if (parsed.data.saveToSecretManager && id) {
      try {
        await client.create(id, `${prefix()}${spec.id}`, parsed.data.value);
      } catch (error) {
        return fail(c, error);
      }
    }
    store(db.settings, spec, parsed.data.value);
    return c.json({ data: view() });
  });

  return app;
}
