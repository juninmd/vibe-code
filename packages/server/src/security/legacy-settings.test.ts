import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";
import { createDb } from "../db";
import { readAccountCredential } from "./account-credentials";
import { readKeyRing } from "./credentials";
import { migrateLegacyProviderKey } from "./legacy-settings";

const key = () =>
  readKeyRing({
    VIBE_CODE_CREDENTIAL_KEY: randomBytes(32).toString("base64"),
    VIBE_CODE_CREDENTIAL_KEY_VERSION: "v1",
  });

function seed(db: ReturnType<typeof createDb>) {
  db.raw
    .prepare("INSERT INTO accounts (id, email) VALUES (?, ?)")
    .run("acc-1", "owner@example.com");
  const workspace = db.workspaces.create({
    name: "W",
    slug: "w",
    ownerAccountId: "acc-1",
  });
  return { accountId: "acc-1", workspace };
}

describe("legacy provider key", () => {
  it("moves the plaintext setting into the owner's encrypted credential", () => {
    const db = createDb(":memory:");
    const { accountId } = seed(db);
    db.settings.set("opencode_go_api_key", "oc_sk_legacy");
    const keys = key();

    expect(migrateLegacyProviderKey(db, keys)).toEqual({ migrated: 1, kept: false });
    expect(db.settings.get("opencode_go_api_key")).toBeNull();
    expect(readAccountCredential(db, accountId, "opencode_go", keys)).toBe("oc_sk_legacy");
  });

  it("leaves the setting alone without a configured key ring", () => {
    const db = createDb(":memory:");
    seed(db);
    db.settings.set("opencode_go_api_key", "oc_sk_legacy");
    expect(migrateLegacyProviderKey(db)).toEqual({ migrated: 0, kept: true });
    expect(db.settings.get("opencode_go_api_key")).toBe("oc_sk_legacy");
  });

  it("reads the global row in per-user mode, when no actor is signed in at boot", () => {
    const previous = {
      id: process.env.GITHUB_OAUTH_CLIENT_ID,
      secret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
    };
    process.env.GITHUB_OAUTH_CLIENT_ID = "test-id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "test-secret";
    try {
      const db = createDb(":memory:");
      const { accountId } = seed(db);
      db.raw
        .prepare("INSERT INTO settings (key, value) VALUES (?, ?)")
        .run("opencode_go_api_key", "oc_sk_legacy");
      const keys = key();

      expect(migrateLegacyProviderKey(db, keys)).toEqual({ migrated: 1, kept: false });
      expect(
        db.raw
          .query<{ value: string }, []>(
            "SELECT value FROM settings WHERE key = 'opencode_go_api_key'"
          )
          .get()
      ).toBeNull();
      expect(readAccountCredential(db, accountId, "opencode_go", keys)).toBe("oc_sk_legacy");
    } finally {
      if (previous.id === undefined) delete process.env.GITHUB_OAUTH_CLIENT_ID;
      else process.env.GITHUB_OAUTH_CLIENT_ID = previous.id;
      if (previous.secret === undefined) delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
      else process.env.GITHUB_OAUTH_CLIENT_SECRET = previous.secret;
    }
  });
});
