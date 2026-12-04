import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { createDb } from "../db";
import { createRunsRouter } from "./runs";

type Db = ReturnType<typeof createDb>;

function makeDb(): Db {
  const db = createDb(":memory:");
  db.settings.set("auth_enabled", "false");
  return db;
}

function seedRunWithLogs(db: Db) {
  const repo = db.repos.create({ url: "https://github.com/test/repo.git" });
  const task = db.tasks.create({ title: "Run logs", repoId: repo.id });
  const run = db.runs.create(task.id, "claude-code");
  db.logs.create(run.id, "stdout", "first");
  const second = db.logs.create(run.id, "stderr", "second");
  return { run, secondId: second.id };
}

function buildApp(db: Db) {
  const app = new Hono();
  app.route("/api/runs", createRunsRouter(db));
  return app;
}

describe("GET /api/runs/:id/logs", () => {
  it("returns all logs for a run", async () => {
    const db = makeDb();
    const { run } = seedRunWithLogs(db);

    const res = await buildApp(db).request(`/api/runs/${run.id}/logs`);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data).toHaveLength(2);
    expect(body.data[0].content).toBe("first");
    expect(body.data[1].content).toBe("second");
  });

  it("supports incremental reads using after", async () => {
    const db = makeDb();
    const { run, secondId } = seedRunWithLogs(db);

    const res = await buildApp(db).request(`/api/runs/${run.id}/logs?after=${secondId - 1}`);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data).toHaveLength(1);
    expect(body.data[0].content).toBe("second");
  });

  it("bounds the response when after is missing or non-numeric", async () => {
    const db = makeDb();
    const { run } = seedRunWithLogs(db);
    for (let i = 0; i < 5000; i++) db.logs.create(run.id, "stdout", `line ${i}`);
    const app = buildApp(db);

    const unbounded = await (await app.request(`/api/runs/${run.id}/logs`)).json();
    expect(unbounded.data.length).toBeLessThanOrEqual(300);

    const garbage = await (await app.request(`/api/runs/${run.id}/logs?limit=abc`)).json();
    expect(garbage.data).toHaveLength(300);
  });

  it("returns not_found when run does not exist", async () => {
    const db = makeDb();

    const res = await buildApp(db).request("/api/runs/missing/logs");
    expect(res.status).toBe(404);
    const body = await res.json();

    expect(body.error).toBe("not_found");
  });
});

describe("GET /api/runs/:id/tool-items", () => {
  it("lists typed tool calls, pages by id and 404s on unknown runs", async () => {
    const db = makeDb();
    const { run } = seedRunWithLogs(db);
    for (const toolId of ["a", "b", "c"]) {
      db.toolItems.upsert({
        runId: run.id,
        toolId,
        toolName: "bash",
        kind: "command",
        status: "completed",
        input: { command: `echo ${toolId}` },
        output: toolId,
      });
    }
    const app = buildApp(db);
    const all = (await (await app.request(`/api/runs/${run.id}/tool-items`)).json()) as {
      data: Array<{ id: number; toolId: string; kind: string; input: { command: string } }>;
    };
    expect(all.data.map((item) => item.toolId)).toEqual(["a", "b", "c"]);
    expect(all.data[0]).toMatchObject({ kind: "command", input: { command: "echo a" } });

    const page = (await (
      await app.request(`/api/runs/${run.id}/tool-items?after=${all.data[0].id}&limit=1`)
    ).json()) as { data: Array<{ toolId: string }> };
    expect(page.data.map((item) => item.toolId)).toEqual(["b"]);

    expect((await app.request("/api/runs/missing/tool-items")).status).toBe(404);
  });
});

describe("GET /api/runs/:id/environment", () => {
  it("returns the prepared environment a run started from", async () => {
    const db = makeDb();
    const repo = db.repos.create({ url: "https://github.com/test/deps.git" });
    const task = db.tasks.create({ title: "Deps", repoId: repo.id });
    const run = db.runs.create(task.id, "opencode");
    const environment = db.environments.upsert({
      repoId: repo.id,
      keyHash: "key-1",
      baseImage: "runner@sha256:1",
      lockfile: "bun.lock",
      lockfileHash: "lock-1",
      packageManager: "bun",
      packageManagerVersion: "1.3.13",
      path: "/data/repos/test+deps.git/vibe-deps/key-1",
      status: "ready",
    });
    db.runs.setEnvironment(run.id, environment.id);

    const res = await buildApp(db).request(`/api/runs/${run.id}/environment`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; status: string; reused?: boolean } };
    expect(body.data.id).toBe(environment.id);
    expect(body.data.status).toBe("ready");
    expect(body.data.reused).toBeUndefined();
  });

  it("returns null when the run has no environment and 404s on unknown runs", async () => {
    const db = makeDb();
    const { run } = seedRunWithLogs(db);

    const res = await buildApp(db).request(`/api/runs/${run.id}/environment`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toBeNull();
    expect((await buildApp(db).request("/api/runs/missing/environment")).status).toBe(404);
  });
});

describe("GET /api/runs/:id/phases", () => {
  it("returns the phase timeline and 404s on unknown runs", async () => {
    const db = makeDb();
    const { run } = seedRunWithLogs(db);
    db.runPhases.switch(run.id, "setup");
    db.runPhases.switch(run.id, "generating");

    const app = buildApp(db);
    const res = await app.request(`/api/runs/${run.id}/phases`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ phase: string; status: string }> };
    expect(body.data.map((phase) => phase.phase)).toEqual(["setup", "generating"]);
    expect(body.data[0].status).toBe("completed");
    expect((await app.request("/api/runs/missing/phases")).status).toBe(404);
  });
});
