import { describe, expect, it } from "bun:test";
import { createDb } from "./index";

function makeDb() {
  return createDb(":memory:");
}

function seedRepo(db: ReturnType<typeof createDb>) {
  const repo = db.repos.create({ url: "https://github.com/test/deps.git" });
  db.repos.updateStatus(repo.id, "ready", "/data/repos/test+deps.git");
  return repo;
}

function environmentInput(repoId: string, keyHash = "abc123") {
  return {
    repoId,
    keyHash,
    baseImage: "ghcr.io/test/runner@sha256:111",
    lockfile: "bun.lock",
    lockfileHash: "lock123",
    packageManager: "bun",
    packageManagerVersion: "1.3.13",
    path: `/data/repos/test+deps.git/vibe-deps/${keyHash}`,
    status: "ready" as const,
  };
}

describe("environment queries", () => {
  it("creates an environment and reads it back by key", () => {
    const db = makeDb();
    const repo = seedRepo(db);

    const created = db.environments.upsert(environmentInput(repo.id));
    expect(created.status).toBe("ready");
    expect(created.repoId).toBe(repo.id);
    expect(created.keyHash).toBe("abc123");

    const found = db.environments.getByKey(repo.id, "abc123");
    expect(found?.id).toBe(created.id);
    expect(db.environments.getById(created.id)?.path).toBe(created.path);
    expect(db.environments.listByRepo(repo.id)).toHaveLength(1);
  });

  it("updates the same row on a repeated key instead of duplicating", () => {
    const db = makeDb();
    const repo = seedRepo(db);
    const first = db.environments.upsert(environmentInput(repo.id));

    const failed = db.environments.upsert({
      ...environmentInput(repo.id),
      path: "/data/repos/test+deps.git/vibe-deps/other",
      status: "failed",
      errorMessage: "install exited 1",
    });

    expect(failed.id).toBe(first.id);
    expect(failed.status).toBe("failed");
    expect(failed.errorMessage).toBe("install exited 1");
    expect(db.environments.listByRepo(repo.id)).toHaveLength(1);
  });

  it("tracks the last use and status transitions", () => {
    const db = makeDb();
    const repo = seedRepo(db);
    const env = db.environments.upsert(environmentInput(repo.id));

    db.environments.touch(env.id);
    db.environments.setStatus(env.id, "stale");
    const updated = db.environments.getById(env.id);
    expect(updated?.status).toBe("stale");
    expect(updated?.errorMessage).toBeNull();
  });

  it("links a run to the environment it started from", () => {
    const db = makeDb();
    const repo = seedRepo(db);
    const task = db.tasks.create({ repoId: repo.id, title: "deps" } as never);
    const run = db.runs.create(task.id, "opencode");
    const env = db.environments.upsert(environmentInput(repo.id));

    db.runs.setEnvironment(run.id, env.id);
    expect(db.runs.getById(run.id)?.environmentId).toBe(env.id);

    db.runs.setEnvironment(run.id, null);
    expect(db.runs.getById(run.id)?.environmentId).toBeNull();
  });
});
