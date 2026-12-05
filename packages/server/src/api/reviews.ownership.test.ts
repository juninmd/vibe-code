import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createDb } from "../db";
import { createReviewsRouter } from "./reviews";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"] as const;

describe("review ownership", () => {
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

  it("keeps one workspace's review rounds and issues away from another account", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const repo = db.repos.create({ url: "https://github.com/o/r", workspaceId: "ws-a" });
    const task = db.tasks.create({ title: "A", repoId: repo.id });
    const round = db.reviewRounds.create({ taskId: task.id, roundNumber: 1 });
    const issue = db.reviewIssues.create({
      roundId: round.id,
      taskId: task.id,
      persona: "p",
      severity: "info",
      title: "t",
      content: "c",
    });
    for (const account of ["acc-a", "acc-b"]) {
      db.raw
        .prepare(
          `INSERT INTO auth_sessions
           (id, github_id, username, access_token, expires_at, account_id, provider)
           VALUES (?, ?, ?, 'token', '9999-01-01T00:00:00.000Z', ?, 'github')`
        )
        .run(
          createHash("sha256").update(`cookie-${account}`).digest("hex"),
          account,
          account,
          account
        );
    }
    const app = new Hono();
    app.route("/api/reviews", createReviewsRouter(db));
    const call = (account: string, path: string, init: RequestInit = {}) =>
      app.request(`/api/reviews${path}`, {
        ...init,
        headers: { Cookie: `vibe_session=cookie-${account}`, "Content-Type": "application/json" },
      });

    // Owner keeps access to its own task, but cannot borrow another task's round by id.
    expect((await call("acc-a", `/${task.id}/rounds`)).status).toBe(200);
    const otherRepo = db.repos.create({ url: "https://github.com/o/s", workspaceId: "ws-b" });
    const otherTask = db.tasks.create({ title: "B", repoId: otherRepo.id });
    const otherRound = db.reviewRounds.create({ taskId: otherTask.id, roundNumber: 1 });
    expect((await call("acc-a", `/${task.id}/rounds/${otherRound.id}/issues`)).status).toBe(404);

    // Another workspace's account is refused on every route that takes a taskId.
    const attacker = "acc-b";
    expect((await call(attacker, `/${task.id}/rounds`)).status).toBe(403);
    expect((await call(attacker, `/${task.id}/rounds/${round.id}`)).status).toBe(403);
    expect((await call(attacker, `/${task.id}/rounds/${round.id}/issues`)).status).toBe(403);
    expect((await call(attacker, `/${task.id}/issues`)).status).toBe(403);
    expect((await call(attacker, `/${task.id}/issues/${issue.id}`)).status).toBe(403);
    expect(
      (
        await call(attacker, `/${task.id}/issues/${issue.id}`, {
          method: "PUT",
          body: JSON.stringify({ status: "fixed" }),
        })
      ).status
    ).toBe(403);
    expect(
      (await call(attacker, `/${task.id}/issues/${issue.id}`, { method: "DELETE" })).status
    ).toBe(403);
    expect(
      (
        await call(attacker, `/${task.id}/rounds`, {
          method: "POST",
          body: JSON.stringify({ roundNumber: 2 }),
        })
      ).status
    ).toBe(403);
    expect(db.reviewIssues.getById(issue.id)).not.toBeNull();
    db.close();
  });
});
