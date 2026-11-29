import { describe, expect, it } from "bun:test";
import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../db";
import { isManagedEnvironmentPath, sweepEnvironments } from "./environment-gc";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-01-31T00:00:00Z");

type Db = ReturnType<typeof createDb>;

async function fixture() {
  const dataDir = await mkdtemp(join(tmpdir(), "vibe-env-gc-"));
  const db = createDb(":memory:");
  const repo = db.repos.create({ url: "https://github.com/test/gc.git" });
  return { dataDir, db, repo };
}

async function seedEnvironment(
  db: Db,
  dataDir: string,
  repoId: string,
  keyHash: string,
  lastUsedDaysAgo: number
) {
  const path = join(dataDir, "repos", "gc.git", "vibe-deps", keyHash);
  await mkdir(join(path, "node_modules"), { recursive: true });
  const env = db.environments.upsert({
    repoId,
    keyHash,
    baseImage: "runner",
    lockfile: "bun.lock",
    lockfileHash: `lock-${keyHash}`,
    packageManager: "bun",
    packageManagerVersion: "1.3.13",
    path,
    status: "ready",
  });
  db.raw
    .prepare("UPDATE environments SET last_used_at = ? WHERE id = ?")
    .run(new Date(NOW.getTime() - lastUsedDaysAgo * DAY).toISOString(), env.id);
  return { ...env, path };
}

describe("environment GC", () => {
  it("prunes environments older than the prune window and frees the directory", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const env = await seedEnvironment(db, dataDir, repo.id, "old", 40);
      const report = await sweepEnvironments(db, dataDir, { now: NOW });

      expect(report.pruned).toBe(1);
      expect(db.environments.getById(env.id)?.status).toBe("pruned");
      await expect(access(env.path)).rejects.toThrow();
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("marks stale before deleting so a recent environment comes back fast", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const env = await seedEnvironment(db, dataDir, repo.id, "warm", 20);
      const report = await sweepEnvironments(db, dataDir, { now: NOW });

      expect(report.markedStale).toBe(1);
      expect(db.environments.getById(env.id)?.status).toBe("stale");
      expect(await access(env.path).then(() => true)).toBe(true);
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("never reaps an environment a running run is using", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const env = await seedEnvironment(db, dataDir, repo.id, "active", 40);
      const task = db.tasks.create({ title: "running", repoId: repo.id });
      const run = db.runs.create(task.id, "opencode");
      db.runs.setEnvironment(run.id, env.id);
      db.runs.updateStatus(run.id, "running");

      const report = await sweepEnvironments(db, dataDir, { now: NOW });
      expect(report.pruned).toBe(0);
      expect(db.environments.getById(env.id)?.status).toBe("ready");
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("keeps only the newest environments per lockfile family", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const first = await seedEnvironment(db, dataDir, repo.id, "one", 1);
      await seedEnvironment(db, dataDir, repo.id, "two", 2);
      await seedEnvironment(db, dataDir, repo.id, "three", 3);
      const fourth = await seedEnvironment(db, dataDir, repo.id, "four", 4);

      const report = await sweepEnvironments(db, dataDir, {
        now: NOW,
        keepPerFamily: 3,
        staleDays: 14,
      });
      expect(report.markedStale).toBe(1);
      expect(db.environments.getById(first.id)?.status).toBe("ready");
      expect(db.environments.getById(fourth.id)?.status).toBe("stale");
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("dry-run reports without mutating or deleting", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const env = await seedEnvironment(db, dataDir, repo.id, "dry", 40);
      const report = await sweepEnvironments(db, dataDir, { now: NOW, dryRun: true });

      expect(report.pruned).toBe(1);
      expect(report.dryRun).toBe(true);
      expect(db.environments.getById(env.id)?.status).toBe("ready");
      expect(await access(env.path).then(() => true)).toBe(true);
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("refuses to delete paths outside the managed vibe-deps layout", async () => {
    const { dataDir, db, repo } = await fixture();
    try {
      const env = db.environments.upsert({
        repoId: repo.id,
        keyHash: "outside",
        baseImage: "runner",
        lockfile: "bun.lock",
        lockfileHash: "lock",
        packageManager: "bun",
        packageManagerVersion: "1",
        path: join(tmpdir(), "not-managed"),
        status: "ready",
      });
      const report = await sweepEnvironments(db, dataDir, { now: NOW });

      expect(report.rejected).toBe(1);
      expect(db.environments.getById(env.id)?.status).toBe("ready");
      expect(isManagedEnvironmentPath(dataDir, env.path)).toBe(false);
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
