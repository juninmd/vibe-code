import { access, rm } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { Environment } from "@vibe-code/shared";
import type { Db } from "../../db";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface EnvironmentGcOptions {
  staleDays?: number;
  pruneDays?: number;
  /** Ready environments kept per (repo, lockfile, package manager). */
  keepPerFamily?: number;
  dryRun?: boolean;
  now?: Date;
}

export interface EnvironmentGcReport {
  markedStale: number;
  pruned: number;
  retained: number;
  missing: number;
  rejected: number;
  dryRun: boolean;
}

/** SQLite `datetime('now')` is UTC without a timezone suffix. */
function parseDbDate(value: string): Date {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

function ageDays(value: string, now: Date): number {
  return (now.getTime() - parseDbDate(value).getTime()) / DAY_MS;
}

/**
 * Only directories inside the data dir, under `vibe-deps/`, may be deleted.
 * A bad row (manual edit, tampered DB) must never turn the reaper into `rm -rf`.
 */
export function isManagedEnvironmentPath(dataDir: string, path: string): boolean {
  const rel = relative(resolve(dataDir), resolve(path));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]/);
  const index = parts.indexOf("vibe-deps");
  return index >= 0 && index < parts.length - 1;
}

async function exists(path: string): Promise<boolean> {
  return access(path)
    .then(() => true)
    .catch(() => false);
}

function familyKey(env: Environment): string {
  return `${env.repoId}\u0000${env.lockfile}\u0000${env.packageManager}`;
}

/**
 * Reaps prepared environments in two stages, matching the industry pattern:
 * `stale` keeps the tree for a fast comeback, `pruned` releases the storage.
 * Queued/running runs and unfinished terminal/remote sessions are never touched.
 */
export async function sweepEnvironments(
  db: Db,
  dataDir: string,
  options: EnvironmentGcOptions = {}
): Promise<EnvironmentGcReport> {
  const staleDays = options.staleDays ?? 14;
  const pruneDays = Math.max(options.pruneDays ?? 30, staleDays);
  const keepPerFamily = Math.max(options.keepPerFamily ?? 3, 1);
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();
  const report: EnvironmentGcReport = {
    markedStale: 0,
    pruned: 0,
    retained: 0,
    missing: 0,
    rejected: 0,
    dryRun,
  };

  const protectedIds = new Set([
    ...db.runs.activeEnvironmentIds(),
    ...db.runs.protectedEnvironmentIds(),
  ]);
  const candidates: Environment[] = [];

  for (const env of db.environments.listAll()) {
    if (env.status === "pruned") continue;
    if (protectedIds.has(env.id)) {
      report.retained++;
      continue;
    }
    if (!isManagedEnvironmentPath(dataDir, env.path)) {
      report.rejected++;
      continue;
    }

    if (env.status === "ready" && !(await exists(env.path))) {
      report.missing++;
      report.pruned++;
      if (!dryRun) db.environments.setStatus(env.id, "pruned", "directory missing");
      continue;
    }

    const age = ageDays(env.lastUsedAt, now);
    if (age > pruneDays) {
      report.pruned++;
      if (!dryRun) {
        await rm(env.path, { recursive: true, force: true });
        db.environments.setStatus(env.id, "pruned", null);
      }
      continue;
    }
    candidates.push(env);
  }

  const marked = new Set<string>();
  for (const env of candidates) {
    if (env.status === "failed") continue;
    if (ageDays(env.lastUsedAt, now) > staleDays) {
      marked.add(env.id);
      report.markedStale++;
      if (!dryRun) db.environments.setStatus(env.id, "stale", null);
    }
  }

  // LRU bound: an old lockfile family cannot keep every version ready forever.
  const families = new Map<string, Environment[]>();
  for (const env of candidates) {
    if (env.status === "failed") continue;
    const key = familyKey(env);
    const list = families.get(key) ?? [];
    list.push(env);
    families.set(key, list);
  }
  for (const list of families.values()) {
    list.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
    for (let index = keepPerFamily; index < list.length; index++) {
      const env = list[index];
      if (marked.has(env.id)) continue;
      marked.add(env.id);
      report.markedStale++;
      if (!dryRun) db.environments.setStatus(env.id, "stale", null);
    }
  }

  report.retained = candidates.filter((env) => !marked.has(env.id)).length;
  return report;
}
