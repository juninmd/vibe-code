import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createDb } from "../db";
import { createTasksRouter } from "./tasks";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"] as const;

describe("bulk task actions stay inside the caller's workspace", () => {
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

  function setup() {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const repoA = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const repoB = db.repos.create({ url: "https://github.com/o/b", workspaceId: "ws-b" });
    const failedA = db.tasks.create({ title: "failed A", repoId: repoA.id });
    db.tasks.update(failedA.id, { status: "failed" });
    const doneA = db.tasks.create({ title: "done A", repoId: repoA.id });
    db.tasks.update(doneA.id, { status: "done" });
    const failedB = db.tasks.create({ title: "failed B", repoId: repoB.id });
    db.tasks.update(failedB.id, { status: "failed" });
    db.raw
      .prepare(
        `INSERT INTO auth_sessions
         (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, 'b', 'b', 'token-b', '9999-01-01T00:00:00.000Z', 'acc-b', 'github')`
      )
      .run(createHash("sha256").update("cookie-b").digest("hex"));
    const app = new Hono();
    app.route("/api/tasks", createTasksRouter(db, { launch: mock() } as never, undefined));
    const post = (path: string) =>
      app.request(`/api/tasks${path}`, {
        method: "POST",
        headers: { Cookie: "vibe_session=cookie-b" },
      });
    return { db, repoA, failedA, doneA, failedB, post };
  }

  it("clear-failed without repo_id deletes only the caller's failed tasks", async () => {
    const { db, failedA, failedB, post } = setup();

    const res = await post("/clear-failed");

    expect(res.status).toBe(200);
    expect(db.tasks.getById(failedA.id)).not.toBeNull();
    expect(db.tasks.getById(failedB.id)).toBeNull();
    db.close();
  });

  it("archive-done without repo_id archives only the caller's done tasks", async () => {
    const { db, doneA, post } = setup();

    const res = await post("/archive-done");

    expect(res.status).toBe(200);
    expect(db.tasks.getById(doneA.id)?.status).toBe("done");
    db.close();
  });

  it("clear-failed with another workspace's repo_id is refused and deletes nothing", async () => {
    const { db, failedA, post } = setup();

    const res = await post(`/clear-failed?repo_id=${failedA.repoId}`);

    expect(res.status).toBe(403);
    expect(db.tasks.getById(failedA.id)).not.toBeNull();
    db.close();
  });

  it("archive-done with another workspace's repo_id is refused and archives nothing", async () => {
    const { db, repoA, doneA, post } = setup();

    const res = await post(`/archive-done?repo_id=${repoA.id}`);

    expect(res.status).toBe(403);
    expect(db.tasks.getById(doneA.id)?.status).toBe("done");
    db.close();
  });
});
