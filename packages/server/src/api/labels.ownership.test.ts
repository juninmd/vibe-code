import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { createDb } from "../db";
import { createLabelsRouter } from "./labels";

const ENV = ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"] as const;

describe("task label access", () => {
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

  it("lets only the owning workspace relabel a task, and reports unknown tasks as 404", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const repo = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const task = db.tasks.create({ title: "task", repoId: repo.id });
    const label = db.labels.create({ name: "bug", color: "#ff0000", repoId: repo.id });
    for (const [cookie, account] of [
      ["cookie-a", "acc-a"],
      ["cookie-b", "acc-b"],
    ]) {
      db.raw
        .prepare(
          `INSERT INTO auth_sessions
           (id, github_id, username, access_token, expires_at, account_id, provider)
           VALUES (?, ?, ?, 'token', '9999-01-01T00:00:00.000Z', ?, 'github')`
        )
        .run(createHash("sha256").update(cookie).digest("hex"), account, account, account);
    }
    const app = new Hono();
    app.route("/api/labels", createLabelsRouter(db));
    const put = (taskId: string, cookie: string) =>
      app.request(`/api/labels/tasks/${taskId}`, {
        method: "PUT",
        headers: { Cookie: `vibe_session=${cookie}`, "Content-Type": "application/json" },
        body: JSON.stringify({ labelIds: [label.id] }),
      });

    expect((await put(task.id, "cookie-b")).status).toBe(403);
    expect(db.labels.getTaskLabels(task.id)).toEqual([]);
    expect((await put(task.id, "cookie-a")).status).toBe(200);
    expect((await put("missing-task", "cookie-a")).status).toBe(404);
    db.close();
  });

  it("scopes repo labels to the owning workspace and rejects cross-repo task labels", async () => {
    const db = createDb(":memory:");
    db.raw.prepare("INSERT INTO accounts (id) VALUES ('acc-a'), ('acc-b')").run();
    db.workspaces.create({ id: "ws-a", name: "a", slug: "a", ownerAccountId: "acc-a" });
    db.workspaces.create({ id: "ws-b", name: "b", slug: "b", ownerAccountId: "acc-b" });
    const repoA = db.repos.create({ url: "https://github.com/o/a", workspaceId: "ws-a" });
    const repoB = db.repos.create({ url: "https://github.com/o/b", workspaceId: "ws-b" });
    const labelA = db.labels.create({ name: "bug", color: "#ff0000", repoId: repoA.id });
    const labelB = db.labels.create({ name: "bug", color: "#00ff00", repoId: repoB.id });
    const taskB = db.tasks.create({ title: "task", repoId: repoB.id });
    for (const [cookie, account] of [
      ["cookie-a", "acc-a"],
      ["cookie-b", "acc-b"],
    ]) {
      db.raw
        .prepare(
          `INSERT INTO auth_sessions
           (id, github_id, username, access_token, expires_at, account_id, provider)
           VALUES (?, ?, ?, 'token', '9999-01-01T00:00:00.000Z', ?, 'github')`
        )
        .run(createHash("sha256").update(cookie).digest("hex"), account, account, account);
    }
    const app = new Hono();
    app.route("/api/labels", createLabelsRouter(db));
    const req = (cookie: string, path: string, init: RequestInit = {}) =>
      app.request(`/api/labels${path}`, {
        ...init,
        headers: { Cookie: `vibe_session=${cookie}`, "Content-Type": "application/json" },
      });

    expect((await req("cookie-b", `?repoId=${repoA.id}`)).status).toBe(403);
    expect(
      (
        await req("cookie-b", "", {
          method: "POST",
          body: JSON.stringify({ name: "pwn", color: "#000000", repoId: repoA.id }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req("cookie-b", `/${labelA.id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: "pwn" }),
        })
      ).status
    ).toBe(403);
    expect((await req("cookie-b", `/${labelA.id}`, { method: "DELETE" })).status).toBe(403);
    expect((await req("cookie-a", `?repoId=${repoA.id}`)).status).toBe(200);
    expect((await req("cookie-a", `/${labelA.id}`, { method: "DELETE" })).status).toBe(200);
    expect(
      (
        await req("cookie-b", `/tasks/${taskB.id}`, {
          method: "PUT",
          body: JSON.stringify({ labelIds: [labelA.id] }),
        })
      ).status
    ).toBe(404);
    expect(
      (await req("cookie-b", `/tasks/${taskB.id}/${labelB.id}`, { method: "POST" })).status
    ).toBe(200);
    db.close();
  });
});
