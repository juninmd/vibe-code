import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createDb } from "../db";
import { createTasksRouter } from "./tasks";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"] as const;

describe("task ownership", () => {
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

  it("never lets one account run another account's task with that owner's token", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const repo = db.repos.create({ url: "https://github.com/o/r", workspaceId: "ws-b" });
    const task = db.tasks.create({ title: "B", repoId: repo.id });
    db.tasks.update(task.id, { status: "failed" });
    db.raw
      .prepare(
        `INSERT INTO auth_sessions
         (id, github_id, username, access_token, expires_at, account_id, provider)
         VALUES (?, 'a', 'a', 'token-a', '9999-01-01T00:00:00.000Z', 'acc-a', 'github')`
      )
      .run(createHash("sha256").update("cookie-a").digest("hex"));
    const orchestrator = { launch: mock(), retryPR: mock() };
    const app = new Hono();
    app.route("/api/tasks", createTasksRouter(db, orchestrator as never, undefined));
    const post = (path: string) =>
      app.request(`/api/tasks${path}`, {
        method: "POST",
        headers: { Cookie: "vibe_session=cookie-a" },
      });

    expect((await post(`/${task.id}/retry-pr`)).status).toBe(403);
    expect((await post(`/${task.id}/launch`)).status).toBe(403);
    await post("/retry-failed");

    expect(orchestrator.retryPR).not.toHaveBeenCalled();
    expect(orchestrator.launch).not.toHaveBeenCalled();
    db.close();
  });
});
