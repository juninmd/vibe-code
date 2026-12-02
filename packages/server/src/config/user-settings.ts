/**
 * With a login configured, every setting and credential belongs to one account
 * and is stored encrypted. Infrastructure limits come from the deployment only,
 * and no provider key is shared through the server environment.
 */
import type { Database } from "bun:sqlite";
import { currentGitHubActor } from "../git/github-actor";
import { decryptCredential, encryptCredential, readKeyRing } from "../security/credentials";

type Env = Record<string, string | undefined>;

/** Deployment-owned: reading returns nothing, so env defaults apply; writing is refused. */
export const INFRA_KEYS = new Set([
  "max_agents",
  "agent_runner",
  "skills_path",
  "auth_enabled",
  "security_legacy_workspace_fallback",
  "expose_worktree_path",
  "auto_sweep",
]);

/** Server state that is not user configuration. */
const SERVER_STATE = new Set([
  "system_hygiene_report",
  // Web Push VAPID identity is server-wide: it must exist before any request
  // and cannot belong to the account that happened to be signed in.
  "push_vapid_public",
  "push_vapid_private",
]);

const SHARED_PROVIDER_ENV = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENCODE_API_KEY",
  "LITELLM_API_KEY",
  "LITELLM_MASTER_KEY",
  "CONTEXT7_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "GITLAB_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "GIT_TOKEN",
  "COPILOT_GITHUB_TOKEN",
];

export function isPerUserMode(env: Env = process.env): boolean {
  return Boolean(
    (env.GITHUB_OAUTH_CLIENT_ID && env.GITHUB_OAUTH_CLIENT_SECRET) ||
      (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET)
  );
}

export function stripSharedProviderEnv(env: Env = process.env): void {
  if (!isPerUserMode(env)) return;
  for (const name of SHARED_PROVIDER_ENV) delete env[name];
}

export class SettingScopeError extends Error {}

export interface SettingsStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  getAll(): Record<string, string>;
}

interface Row {
  account_id: string;
  kind: `setting:${string}`;
  version: string;
  iv: Uint8Array;
  tag: Uint8Array;
  ciphertext: Uint8Array;
}

function decrypt(row: Row): string {
  return decryptCredential(
    {
      version: row.version,
      iv: Buffer.from(row.iv),
      tag: Buffer.from(row.tag),
      ciphertext: Buffer.from(row.ciphertext),
    },
    row.account_id,
    row.kind,
    readKeyRing()
  );
}

/** Wraps the global store; behaves exactly like it when no login is configured. */
export function scopedSettings(db: Database, global: SettingsStore): SettingsStore {
  const read = (accountId: string, key: string): string | null => {
    const row = db
      .query<Row, [string, string]>(
        "SELECT * FROM account_credentials WHERE account_id = ? AND kind = ?"
      )
      .get(accountId, `setting:${key}`);
    return row ? decrypt(row) : null;
  };

  return {
    get(key) {
      if (!isPerUserMode() || SERVER_STATE.has(key)) return global.get(key);
      const { accountId } = currentGitHubActor();
      return accountId && !INFRA_KEYS.has(key) ? read(accountId, key) : null;
    },
    set(key, value) {
      if (!isPerUserMode() || SERVER_STATE.has(key)) return global.set(key, value);
      if (INFRA_KEYS.has(key)) throw new SettingScopeError(`"${key}" is set by the deployment`);
      const { accountId } = currentGitHubActor();
      if (!accountId) throw new SettingScopeError(`"${key}" needs a signed-in account`);
      const kind = `setting:${key}` as const;
      if (!value) {
        db.prepare("DELETE FROM account_credentials WHERE account_id = ? AND kind = ?").run(
          accountId,
          kind
        );
        return;
      }
      const sealed = encryptCredential(value, accountId, kind, readKeyRing());
      db.prepare(
        `INSERT INTO account_credentials (account_id, kind, version, iv, tag, ciphertext)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, kind) DO UPDATE SET version = excluded.version,
           iv = excluded.iv, tag = excluded.tag, ciphertext = excluded.ciphertext,
           updated_at = datetime('now')`
      ).run(accountId, kind, sealed.version, sealed.iv, sealed.tag, sealed.ciphertext);
    },
    getAll() {
      if (!isPerUserMode()) return global.getAll();
      const { accountId } = currentGitHubActor();
      if (!accountId) return {};
      const rows = db
        .query<Row, [string]>(
          "SELECT * FROM account_credentials WHERE account_id = ? AND kind LIKE 'setting:%'"
        )
        .all(accountId);
      return Object.fromEntries(rows.map((row) => [row.kind.slice(8), decrypt(row)]));
    },
  };
}

const SECRET_KEY = /key|token|secret|authorization|password/i;

/** Secret-looking leaves of a JSON setting, e.g. headers inside `mcp_servers`. */
function nestedSecrets(node: unknown, secret = false): string[] {
  if (typeof node === "string") return secret ? [node, node.replace(/^(Bearer|Basic) /i, "")] : [];
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([name, child]) =>
    nestedSecrets(child, secret || SECRET_KEY.test(name))
  );
}

/** Every account's stored secrets, so logs and live messages can redact them. */
export function allAccountSecrets(db: { raw: Database }): string[] {
  const rows = db.raw.query<Row, []>("SELECT * FROM account_credentials").all();
  return rows.flatMap((row) => {
    try {
      const value = decrypt(row);
      if (row.kind.endsWith("custom_providers") || row.kind.endsWith("mcp_servers")) {
        return nestedSecrets(JSON.parse(value));
      }
      return SECRET_KEY.test(row.kind) || !row.kind.startsWith("setting:") ? [value] : [];
    } catch {
      console.warn("[settings] a stored value cannot be redacted: unreadable", { kind: row.kind });
      return [];
    }
  });
}
