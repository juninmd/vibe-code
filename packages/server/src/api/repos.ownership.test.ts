import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createDb } from "../db";
import { createReposRouter } from "./repos";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"] as const;

describe("repository ownership", () => {
  const saved = ENV.map((key) => [key, process.env[key]] as const);
  beforeEach(() => {
    for (const key of ENV) process.env[key] = "x";
  });
  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("deletes only repositories of the requester's workspace", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const mine = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const theirs = db.repos.create({ url: "https://github.com/o/b", workspaceId: "ws-b" });
    db.raw
      .prepare(
        `INSERT INTO auth_sessions
         (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, 'a', 'a', 'token-a', '9999-01-01T00:00:00.000Z', 'acc-a', 'github')`
      )
      .run(createHash("sha256").update("cookie-a").digest("hex"));
    const app = new Hono();
    app.route("/api/repos", createReposRouter(db, {} as never, {} as never));
    const remove = (
      id: string,
      headers: Record<string, string> = { Cookie: "vibe_session=cookie-a" }
    ) => app.request(`/api/repos/${id}`, { method: "DELETE", headers });

    expect((await remove(theirs.id)).status).toBe(403);
    expect((await remove(theirs.id, {})).status).toBe(401);
    expect(db.repos.getById(theirs.id)).toBeTruthy();
    expect((await remove(mine.id)).status).toBe(200);
    expect(db.repos.getById(mine.id)).toBeFalsy();
    db.close();
  });

  it("purges local clones only within the requester's workspace", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const mine = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const theirs = db.repos.create({ url: "https://github.com/o/b", workspaceId: "ws-b" });
    db.repos.updateStatus(mine.id, "ready", "/clones/a.git");
    db.repos.updateStatus(theirs.id, "ready", "/clones/b.git");
    db.raw
      .prepare(
        `INSERT INTO auth_sessions
         (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, 'a', 'a', 'token-a', '9999-01-01T00:00:00.000Z', 'acc-a', 'github')`
      )
      .run(createHash("sha256").update("cookie-a").digest("hex"));
    const deletedPaths: string[] = [];
    const git = {
      deleteLocalRepo: async (barePath: string) => {
        deletedPaths.push(barePath);
      },
    };
    const app = new Hono();
    const hub = { broadcastAll: () => {} };
    app.route("/api/repos", createReposRouter(db, git as never, hub as never));
    const purge = (headers: Record<string, string>) =>
      app.request("/api/repos/local-clones/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ confirm: true }),
      });

    expect((await purge({})).status).toBe(401);
    expect(deletedPaths).toEqual([]);

    const res = await purge({ Cookie: "vibe_session=cookie-a" });
    expect(res.status).toBe(200);
    expect(deletedPaths).toEqual(["/clones/a.git"]);
    expect(db.repos.getById(theirs.id)?.localPath).toBe("/clones/b.git");
    db.close();
  });

  it("guards repo sub-routes against requests from another workspace", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const mine = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const theirs = db.repos.create({ url: "https://github.com/o/b", workspaceId: "ws-b" });
    db.raw
      .prepare(
        `INSERT INTO auth_sessions
         (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, 'a', 'a', 'token-a', '9999-01-01T00:00:00.000Z', 'acc-a', 'github')`
      )
      .run(createHash("sha256").update("cookie-a").digest("hex"));
    const app = new Hono();
    app.route("/api/repos", createReposRouter(db, {} as never, {} as never));
    const call = (method: string, path: string) =>
      app.request(`/api/repos/${path}`, {
        method,
        headers: { Cookie: "vibe_session=cookie-a" },
      });

    db.repos.updateStatus(theirs.id, "ready");
    expect((await call("GET", theirs.id)).status).toBe(403);
    expect((await call("GET", `${theirs.id}/findings`)).status).toBe(403);
    expect((await call("POST", `${theirs.id}/refresh`)).status).toBe(403);
    expect((await call("DELETE", `${theirs.id}/local-clone`)).status).toBe(403);
    expect(db.repos.getById(theirs.id)?.status).toBe("ready");

    expect((await call("GET", mine.id)).status).toBe(200);
    expect((await call("GET", `${mine.id}/findings`)).status).toBe(200);
    db.close();
  });
});
