import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createDb, type Db } from "../db";
import { agentProcessEnv } from "../utils/agent-env";
import { activeSessionTokens, runAsAccount, runAsRepoOwner } from "./github-actor";
import { resolveGitHubToken } from "./github-credentials";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET", "GITHUB_TOKEN"] as const;
let db: Db;

function session(account: string, token: string, expiresInMs = 60_000) {
  db.raw.prepare("INSERT OR IGNORE INTO accounts (id) VALUES (?)").run(account);
  db.raw
    .prepare(
      `INSERT INTO auth_sessions
       (id, github_id, username, access_token, expires_at, account_id, provider)
       VALUES (?, ?, ?, ?, ?, ?, 'github')`
    )
    .run(
      `s-${token}`,
      account,
      account,
      token,
      new Date(Date.now() + expiresInMs).toISOString(),
      account
    );
}

const token = () => resolveGitHubToken(db);

describe("per-user GitHub token", () => {
  const saved = ENV.map((key) => [key, process.env[key]] as const);

  beforeEach(() => {
    db = createDb(":memory:");
    process.env.GITHUB_OAUTH_CLIENT_ID = "id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "secret";
    process.env.GITHUB_TOKEN = "env-token";
    db.raw
      .prepare("INSERT INTO settings (key, value) VALUES ('github_token', 'global-token')")
      .run();
  });
  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    db.close();
  });

  it("never falls back to a global or env token outside an account", () => {
    session("acc-a", "token-a");
    expect(token()).toBeUndefined();
  });

  it("gives each account only its own token, also across awaits", async () => {
    session("acc-a", "token-a");
    session("acc-b", "token-b");
    const read = async () => {
      await Promise.resolve();
      return token();
    };
    expect(
      await Promise.all([runAsAccount(db, "acc-a", read), runAsAccount(db, "acc-b", read)])
    ).toEqual(["token-a", "token-b"]);
  });

  it("drops the outer account when the target one has no live session", () => {
    session("acc-a", "token-a");
    session("acc-b", "token-b", -1000);
    runAsAccount(db, "acc-a", () => {
      expect(runAsAccount(db, "acc-b", token)).toBeUndefined();
      expect(runAsAccount(db, undefined, token)).toBeUndefined();
    });
  });

  it("acts as the workspace owner for a repository", () => {
    session("acc-a", "token-a");
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    const repo = db.repos.create({ url: "https://github.com/o/r" } as never);
    expect(runAsRepoOwner(db, repo.id, token)).toBeUndefined();
    db.raw.prepare("UPDATE repositories SET workspace_id = 'ws-a' WHERE id = ?").run(repo.id);
    expect(runAsRepoOwner(db, repo.id, token)).toBe("token-a");
  });

  it("never hands the server's own GitHub token to agents", () => {
    const env = agentProcessEnv({ ...process.env, GH_TOKEN: "env-gh" });
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
  });

  it("lists live session tokens for log redaction", () => {
    session("acc-a", "token-a");
    session("acc-b", "token-b", -1000);
    expect(activeSessionTokens(db)).toEqual(["token-a"]);
  });
});
