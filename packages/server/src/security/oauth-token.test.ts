import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";
import { createDb } from "../db";
import { readKeyRing } from "./credentials";
import { migrateStoredOAuthTokens, openOAuthToken, sealOAuthToken } from "./oauth-token";

function ring() {
  return readKeyRing({
    VIBE_CODE_CREDENTIAL_KEY: randomBytes(32).toString("base64"),
    VIBE_CODE_CREDENTIAL_KEY_VERSION: "v1",
  });
}

describe("OAuth tokens at rest", () => {
  it("seals and opens with the account-bound key", () => {
    const keys = ring();
    const sealed = sealOAuthToken("gho_live_token", "acc-1", keys);
    expect(sealed.startsWith("enc:")).toBe(true);
    expect(sealed).not.toContain("gho_live_token");
    expect(openOAuthToken(sealed, "acc-1", keys)).toBe("gho_live_token");
    // Bound to the account: another account cannot read it.
    expect(openOAuthToken(sealed, "acc-2", keys)).toBe("");
  });

  it("keeps legacy plaintext readable and seals it on migration", () => {
    const keys = ring();
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-1')").run();
    db.raw
      .prepare(
        `INSERT INTO auth_sessions (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run("hash", "1", "octocat", "gho_plain", "2099-01-01T00:00:00.000Z", "acc-1", "github");
    db.raw
      .prepare(
        `INSERT INTO account_identities (provider, subject, account_id, email, username, access_token)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run("github", "1", "acc-1", "a@b.c", "octocat", "gho_plain");

    expect(openOAuthToken("gho_plain", "acc-1", keys)).toBe("gho_plain");
    const changed = migrateStoredOAuthTokens(db, keys);
    expect(changed).toBe(2);
    const session = db.raw
      .query<{ access_token: string }, []>("SELECT access_token FROM auth_sessions")
      .get();
    expect(session?.access_token.startsWith("enc:")).toBe(true);
    expect(openOAuthToken(session?.access_token, "acc-1", keys)).toBe("gho_plain");
    expect(
      db.raw
        .query<{ access_token: string }, []>("SELECT access_token FROM account_identities")
        .get()?.access_token
    ).toBe("");
  });
});
