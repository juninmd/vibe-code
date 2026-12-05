import { Hono } from "hono";
import { z } from "zod";
import { checkLiteLLMHealth, getLiteLLMBaseUrl, listLiteLLMModels } from "../agents/litellm-client";
import { readOpenCodeProviderSettings } from "../agents/opencode-providers";
import type { Orchestrator } from "../agents/orchestrator";
import { getCurrentUser } from "../auth";
import { isPerUserMode } from "../config/user-settings";
import type { Db } from "../db";
import { resolveGitHubToken } from "../git/github-credentials";
import type { ProviderRegistry } from "../git/providers/registry";
import { storeGitLabPersonalToken } from "../integrations/gitlab-oauth";
import { githubMcpServer, readUserMcpServers } from "../mcp/default-servers";
import { resolveTelegramConfig } from "../notifications/telegram";
import { isGitHubOAuthConfigured } from "../oauth/github";
import {
  deleteAccountCredential,
  readAccountCredential,
  setAccountCredential,
} from "../security/account-credentials";
import type { SkillsLoader } from "../skills/loader";
import { clearModelCatalogCache } from "../terminal/model-catalog-cache";

function maskToken(token: string | null | undefined): string {
  if (!token || token.length < 5) return "";
  return "•".repeat(token.length - 4) + token.slice(-4);
}

// Returns "server.KEY" for the first masked env value with no stored original to restore.
function findUnrestorableMaskedEnv(
  storedJson: string | null,
  updated: Record<string, any>
): string | null {
  let stored: Record<string, any> = {};
  try {
    stored = JSON.parse(storedJson || "{}") ?? {};
  } catch {}
  for (const [name, server] of Object.entries(updated)) {
    const env = server?.environment;
    if (!env || typeof env !== "object") continue;
    for (const [key, val] of Object.entries(env)) {
      if (typeof val === "string" && val.includes("•") && !stored[name]?.environment?.[key]) {
        return `${name}.${key}`;
      }
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object";
}

function maskMcpSecrets(mcpServers: Record<string, any>): Record<string, any> {
  const masked = JSON.parse(JSON.stringify(mcpServers));
  for (const serverName of Object.keys(masked)) {
    const server = masked[serverName];
    if (isRecord(server) && isRecord(server.environment)) {
      for (const envKey of Object.keys(server.environment)) {
        const lowerKey = envKey.toLowerCase();
        if (
          lowerKey.includes("token") ||
          lowerKey.includes("key") ||
          lowerKey.includes("secret") ||
          lowerKey.includes("password")
        ) {
          server.environment[envKey] = maskToken(server.environment[envKey]);
        }
      }
    }
    // Remote servers carry credentials in headers (e.g. Authorization); mask every value.
    if (isRecord(server) && isRecord(server.headers)) {
      for (const headerName of Object.keys(server.headers)) {
        const value = server.headers[headerName];
        server.headers[headerName] = typeof value === "string" ? maskToken(value) : "";
      }
    }
  }
  return masked;
}

// Puts back the stored value wherever the client echoed a masked placeholder.
function restoreMaskedFields(
  updated: unknown,
  existing: unknown,
  field: "environment" | "headers"
): void {
  if (!isRecord(updated) || !isRecord(updated[field])) return;
  if (!isRecord(existing) || !isRecord(existing[field])) return;
  for (const key of Object.keys(updated[field])) {
    const val = updated[field][key];
    if (typeof val === "string" && (val.includes("•") || val === "")) {
      const originalVal = existing[field][key];
      if (originalVal) updated[field][key] = originalVal;
    }
  }
}

const updateSettingsSchema = z.object({
  githubToken: z.string().optional(),
  gitlabToken: z.string().optional(),
  gitlabBaseUrl: z.string().optional(),
  litellmBaseUrl: z.string().optional(),
  litellmEnabled: z.boolean().optional(),
  litellmApiKey: z.string().max(4096).optional(),
  litellmModels: z.string().max(10_000).optional(),
  opencodeGoApiKey: z.string().max(4096).optional(),
  geminiApiKey: z.string().optional(),
  anthropicApiKey: z.string().optional(),
  openaiApiKey: z.string().optional(),
  skillsPath: z.string().optional(),
  theme: z.string().optional(),
  maxAgents: z.number().int().min(1).max(50).optional(),
  autoSweep: z.boolean().optional(),
  telegramBotToken: z.string().optional(),
  telegramChatId: z.string().optional(),
  telegramEnabled: z.boolean().optional(),
  mcpServers: z.any().optional(),
});

export function createSettingsRouter(
  db: Db,
  providerRegistry?: ProviderRegistry,
  skillsLoader?: SkillsLoader,
  orchestrator?: Orchestrator
) {
  const app = new Hono();

  // GET /api/settings — return current settings (tokens masked)
  app.get("/", (c) => {
    const ghToken = resolveGitHubToken(db) ?? "";
    const glToken = db.settings.get("gitlab_token");
    const glBaseUrl = db.settings.get("gitlab_base_url") || "https://gitlab.com";
    const theme = db.settings.get("theme") || "dark";
    const litellmBaseUrl = getLiteLLMBaseUrl(db.settings.get("litellm_base_url"));
    const litellmEnabled = db.settings.get("litellm_enabled") !== "false";
    const skillsPath =
      process.env.VIBE_CODE_SKILLS_PATH || db.settings.get("skills_path") || "~/.agents";
    const maxAgents =
      orchestrator?.maxConcurrentAgents ??
      Number(db.settings.get("max_agents") || process.env.VIBE_CODE_MAX_AGENTS || 4);
    const geminiApiKey = db.settings.get("gemini_api_key");
    const anthropicApiKey = db.settings.get("anthropic_api_key");
    const openaiApiKey = db.settings.get("openai_api_key");
    const providers = readOpenCodeProviderSettings(db.settings);
    const accountId = getCurrentUser(db, c)?.accountId;
    let accountGoKey: string | null = null;
    if (accountId) {
      try {
        accountGoKey = readAccountCredential(db, accountId, "opencode_go");
      } catch {
        accountGoKey = null;
      }
    }
    const goApiKey = accountGoKey ?? providers.goApiKey;
    const telegram = resolveTelegramConfig(db);

    const mcpServers = readUserMcpServers(db.settings);
    const ghMcpToken = resolveGitHubToken(db);
    if (!mcpServers.github && ghMcpToken) mcpServers.github = githubMcpServer(ghMcpToken);

    return c.json({
      data: {
        github: {
          token: maskToken(ghToken),
          tokenSet: !!ghToken,
          username: db.settings.get("github_username") || undefined,
        },
        gitlab: {
          token: maskToken(glToken),
          tokenSet: !!glToken,
          baseUrl: glBaseUrl,
          username: db.settings.get("gitlab_username") || undefined,
        },
        litellm: {
          baseUrl: litellmBaseUrl,
          enabled: litellmEnabled,
          apiKeySet: !!providers.litellm.apiKey,
          apiKey: maskToken(providers.litellm.apiKey),
          models: providers.litellm.models,
        },
        opencodeGo: {
          tokenSet: !!goApiKey,
          token: maskToken(goApiKey),
        },
        apiKeys: {
          gemini: { token: maskToken(geminiApiKey), tokenSet: !!geminiApiKey },
          anthropic: { token: maskToken(anthropicApiKey), tokenSet: !!anthropicApiKey },
          openai: { token: maskToken(openaiApiKey), tokenSet: !!openaiApiKey },
        },
        skillsPath,
        theme,
        maxAgents,
        autoSweep:
          db.settings.get("auto_sweep") !== "false" && process.env.VIBE_CODE_AUTO_SWEEP !== "false",
        telegram: {
          botToken: maskToken(telegram.token),
          botTokenSet: !!telegram.token,
          chatId: telegram.chatId || "",
          enabled: telegram.enabled,
        },
        mcpServers: maskMcpSecrets(mcpServers),
        // Legacy compat
        githubToken: maskToken(ghToken),
        githubTokenSet: !!ghToken,
      },
    });
  });

  // PUT /api/settings — update settings
  app.put("/", async (c) => {
    const body = await c.req.json();
    const parsed = updateSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }
    if (isPerUserMode()) {
      const infra = ["maxAgents", "skillsPath", "autoSweep", "exposeWorktreePath"].filter(
        (field) => (parsed.data as Record<string, unknown>)[field] !== undefined
      );
      if (infra.length > 0) {
        const message = `Set by the deployment: ${infra.join(", ")}`;
        return c.json({ error: "managed_by_deployment", message }, 400);
      }
    }
    if (parsed.data.githubToken && isGitHubOAuthConfigured()) {
      return c.json({ error: "managed_by_login", message: "GitHub access comes from login" }, 400);
    }
    if (parsed.data.mcpServers !== undefined) {
      // Checked before any write so a rejected PUT stores nothing.
      const unrestorable = findUnrestorableMaskedEnv(
        db.settings.get("mcp_servers"),
        parsed.data.mcpServers
      );
      if (unrestorable) {
        const message = `Re-enter ${unrestorable}: no stored value to restore`;
        return c.json({ error: "masked_secret", message }, 400);
      }
    }
    if (parsed.data.githubToken !== undefined) {
      db.settings.set("github_token", parsed.data.githubToken);
      // Auto-fetch username if token is set
      if (parsed.data.githubToken && providerRegistry) {
        try {
          const adapter = providerRegistry.get("github");
          if (adapter) {
            const user = await adapter.getUser(parsed.data.githubToken);
            db.settings.set("github_username", user.username);
          }
        } catch {
          /* best effort */
        }
      } else {
        db.settings.set("github_username", "");
      }
    }
    if (parsed.data.gitlabToken !== undefined) {
      storeGitLabPersonalToken(db.settings, parsed.data.gitlabToken);
      // Auto-fetch username if token is set
      if (parsed.data.gitlabToken && providerRegistry) {
        try {
          const adapter = providerRegistry.get("gitlab");
          if (adapter) {
            const user = await adapter.getUser(parsed.data.gitlabToken);
            db.settings.set("gitlab_username", user.username);
          }
        } catch {
          /* best effort */
        }
      } else {
        db.settings.set("gitlab_username", "");
      }
    }
    if (parsed.data.gitlabBaseUrl !== undefined) {
      db.settings.set("gitlab_base_url", parsed.data.gitlabBaseUrl);
      if (providerRegistry) providerRegistry.rebuildGitLab();
    }
    if (parsed.data.litellmBaseUrl !== undefined) {
      db.settings.set("litellm_base_url", parsed.data.litellmBaseUrl.trim());
    }
    if (parsed.data.litellmEnabled !== undefined) {
      db.settings.set("litellm_enabled", parsed.data.litellmEnabled ? "true" : "false");
    }
    if (parsed.data.litellmApiKey !== undefined) {
      db.settings.set("litellm_api_key", parsed.data.litellmApiKey.trim());
    }
    if (parsed.data.litellmModels !== undefined) {
      db.settings.set("litellm_models", parsed.data.litellmModels.trim());
    }
    if (parsed.data.opencodeGoApiKey !== undefined) {
      const value = parsed.data.opencodeGoApiKey.trim();
      const accountId = getCurrentUser(db, c)?.accountId;
      if (accountId) {
        try {
          if (value) setAccountCredential(db, accountId, "opencode_go", value);
          else deleteAccountCredential(db, accountId, "opencode_go");
        } catch (error) {
          return c.json(
            {
              error: "credentials_not_configured",
              message:
                error instanceof Error
                  ? error.message
                  : "Credential encryption is not configured on the server",
            },
            503
          );
        }
        // Never keep a plaintext copy beside the encrypted credential.
        db.raw.prepare("DELETE FROM settings WHERE key = 'opencode_go_api_key'").run();
      } else {
        db.settings.set("opencode_go_api_key", value);
      }
    }
    if (parsed.data.geminiApiKey !== undefined) {
      db.settings.set("gemini_api_key", parsed.data.geminiApiKey.trim());
    }
    if (parsed.data.anthropicApiKey !== undefined) {
      db.settings.set("anthropic_api_key", parsed.data.anthropicApiKey.trim());
    }
    if (parsed.data.openaiApiKey !== undefined) {
      db.settings.set("openai_api_key", parsed.data.openaiApiKey.trim());
    }
    if (parsed.data.skillsPath !== undefined) {
      const trimmed = parsed.data.skillsPath.trim();
      db.settings.set("skills_path", trimmed);
      skillsLoader?.updatePath(trimmed);
    }
    if (parsed.data.theme !== undefined) {
      db.settings.set("theme", parsed.data.theme);
    }
    if (parsed.data.maxAgents !== undefined) {
      const clamped = Math.max(1, Math.min(50, parsed.data.maxAgents));
      db.settings.set("max_agents", String(clamped));
      orchestrator?.setMaxConcurrent(clamped);
    }
    if (parsed.data.autoSweep !== undefined) {
      db.settings.set("auto_sweep", parsed.data.autoSweep ? "true" : "false");
    }
    if (parsed.data.telegramBotToken !== undefined) {
      db.settings.set("telegram_bot_token", parsed.data.telegramBotToken.trim());
    }
    if (parsed.data.telegramChatId !== undefined) {
      db.settings.set("telegram_chat_id", parsed.data.telegramChatId.trim());
    }
    if (parsed.data.telegramEnabled !== undefined) {
      db.settings.set("telegram_enabled", parsed.data.telegramEnabled ? "true" : "false");
    }
    if (parsed.data.mcpServers !== undefined) {
      const existingStr = db.settings.get("mcp_servers") || "{}";
      let existing: Record<string, any> = {};
      try {
        existing = JSON.parse(existingStr);
      } catch {}

      const updated = parsed.data.mcpServers;
      for (const serverName of Object.keys(updated)) {
        restoreMaskedFields(updated[serverName], existing[serverName], "environment");
        restoreMaskedFields(updated[serverName], existing[serverName], "headers");
      }
      db.settings.set("mcp_servers", JSON.stringify(updated, null, 2));
    }
    // A key, gateway or CLI change invalidates the cached model catalog.
    clearModelCatalogCache();
    return c.json({ data: { ok: true } });
  });

  // POST /api/settings/test/telegram — send a test message
  app.post("/test/telegram", async (c) => {
    const telegram = resolveTelegramConfig(db);
    if (!telegram.enabled || !telegram.token || !telegram.chatId) {
      return c.json({ data: { ok: false, error: "Bot token and Chat ID are required" } });
    }
    try {
      const url = `https://api.telegram.org/bot${telegram.token}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: telegram.chatId,
          text: "✅ <b>Vibe Code</b> — Telegram integration is working!",
          parse_mode: "HTML",
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        return c.json({ data: { ok: false, error: `Telegram API error ${res.status}: ${body}` } });
      }
      return c.json({ data: { ok: true } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ data: { ok: false, error: msg } });
    }
  });

  // POST /api/settings/test/:provider — test connection for a provider
  app.post("/test/:provider", async (c) => {
    const provider = c.req.param("provider") as "github" | "gitlab";
    if (!providerRegistry) {
      return c.json({ data: { ok: false, error: "Provider registry not available" } });
    }
    const adapter = providerRegistry.get(provider);
    const token = providerRegistry.getToken(provider);
    if (!adapter || !token) {
      return c.json({ data: { ok: false, error: `No token configured for ${provider}` } });
    }
    try {
      const user = await adapter.getUser(token);
      db.settings.set(`${provider}_username`, user.username);
      return c.json({ data: { ok: true, username: user.username } });
    } catch (err: any) {
      return c.json({ data: { ok: false, error: err.message || String(err) } });
    }
  });

  // GET /api/settings/litellm/health — proxy to LiteLLM health endpoint
  app.get("/litellm/health", async (c) => {
    const baseUrl = getLiteLLMBaseUrl(db.settings.get("litellm_base_url"));
    const providers = readOpenCodeProviderSettings(db.settings);
    // Any OpenAI-compatible gateway works: reachable /v1/models with the key counts as healthy.
    const [healthy, models] = await Promise.all([
      checkLiteLLMHealth(baseUrl),
      providers.litellm.apiKey
        ? listLiteLLMModels(baseUrl, providers.litellm.apiKey)
        : Promise.resolve([] as string[]),
    ]);
    return c.json({ data: { ok: healthy || models.length > 0, baseUrl, models } });
  });

  return app;
}
