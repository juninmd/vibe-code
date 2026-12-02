import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createDb, type Db } from "../db";
import { runAsAccount } from "../git/github-actor";
import { allAccountSecrets, stripSharedProviderEnv } from "./user-settings";

const ENV = [
  "GITHUB_OAUTH_CLIENT_ID",
  "GITHUB_OAUTH_CLIENT_SECRET",
  "VIBE_CODE_CREDENTIAL_KEY",
] as const;
let db: Db;

describe("per-user settings", () => {
  const saved = ENV.map((key) => [key, process.env[key]] as const);
  beforeEach(() => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "secret";
    process.env.VIBE_CODE_CREDENTIAL_KEY = Buffer.alloc(32, 7).toString("base64");
    db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.raw.prepare("INSERT INTO settings (key, value) VALUES ('openai_api_key', 'global')").run();
  });
  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    db.close();
  });

  const read = () => db.settings.get("openai_api_key");

  it("isolates each account and never falls back to a global value", () => {
    runAsAccount(db, "acc-a", () => db.settings.set("openai_api_key", "key-a"));
    expect(runAsAccount(db, "acc-a", read)).toBe("key-a");
    expect(runAsAccount(db, "acc-b", read)).toBeNull();
    expect(read()).toBeNull();
  });

  it("stores values encrypted and removes them when cleared", () => {
    runAsAccount(db, "acc-a", () => db.settings.set("openai_api_key", "plain-key"));
    const rows = db.raw.query<{ ciphertext: Uint8Array }, []>(
      "SELECT ciphertext FROM account_credentials"
    );
    expect(Buffer.from(rows.get()?.ciphertext ?? []).toString()).not.toContain("plain-key");
    expect(allAccountSecrets(db)).toContain("plain-key");
    runAsAccount(db, "acc-a", () => db.settings.set("openai_api_key", ""));
    expect(rows.all()).toHaveLength(0);
  });

  it("refuses writes without an account and ignores infrastructure keys", () => {
    expect(() => db.settings.set("openai_api_key", "x")).toThrow();
    runAsAccount(db, "acc-a", () => {
      expect(() => db.settings.set("max_agents", "99")).toThrow();
      expect(db.settings.get("max_agents")).toBeNull();
    });
  });

  it("redacts secrets nested in indented JSON settings", () => {
    const servers = { x: { headers: { Authorization: "Bearer nested-secret" } } };
    runAsAccount(db, "acc-a", () =>
      db.settings.set("mcp_servers", JSON.stringify(servers, null, 2))
    );
    expect(allAccountSecrets(db)).toContain("nested-secret");
  });

  it("drops shared provider keys from the server environment", () => {
    const env: Record<string, string | undefined> = {
      GITHUB_OAUTH_CLIENT_ID: "id",
      GITHUB_OAUTH_CLIENT_SECRET: "s",
      OPENAI_API_KEY: "shared",
      LITELLM_MASTER_KEY: "shared",
    };
    stripSharedProviderEnv(env);
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.LITELLM_MASTER_KEY).toBeUndefined();
    expect(env.GITHUB_OAUTH_CLIENT_SECRET).toBe("s");
  });

  it("lets server state be written at boot without a signed-in account", () => {
    // Regression: the push service generates the VAPID pair during startup, when
    // no account is acting. A per-account write threw and the server crash-looped.
    expect(() => db.settings.set("push_vapid_public", "key")).not.toThrow();
    expect(db.settings.get("push_vapid_public")).toBe("key");
  });
});
