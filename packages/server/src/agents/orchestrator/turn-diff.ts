// Diff of a single turn (idea from T3 Code's per-turn diff scope, MIT): the worktree snapshot taken
// before the turn against the snapshot before the next one, or against the worktree as it is now.
import type { DiffFileSummary } from "@vibe-code/shared";
import type { Db } from "../../db";
import { parseNameStatusZ, parseNumstatZ } from "../../git/diff-z";
import { git, snapshotTree } from "./checkpoints";

export type TurnRange =
  | { ok: true; worktree: string; from: string; to: string | null }
  | { ok: false; status: 404 | 409; message: string };

/** Resolves the `from`/`to` of a turn; `to` is null while the turn is the latest one. */
export function resolveTurnRange(db: Db, taskId: string, runId: string): TurnRange {
  const runs = db.runs.listByTask(taskId).filter((run) => !run.rewoundAt); // newest first
  const index = runs.findIndex((run) => run.id === runId);
  const run = runs[index];
  if (!run) return { ok: false, status: 404, message: "Turn not found" };
  if (!run.checkpoint || !run.worktreePath)
    return { ok: false, status: 409, message: "This turn has no checkpoint to compare." };
  const next = runs[index - 1];
  if (next && !next.checkpoint)
    return { ok: false, status: 409, message: "The next turn has no checkpoint to compare." };
  return {
    ok: true,
    worktree: run.worktreePath,
    from: run.checkpoint,
    to: next?.checkpoint ?? null,
  };
}

async function endRef(range: Extract<TurnRange, { ok: true }>) {
  return range.to ?? (await snapshotTree(range.worktree));
}

export async function turnDiffSummary(
  range: Extract<TurnRange, { ok: true }>
): Promise<DiffFileSummary[]> {
  const to = await endRef(range);
  const [numstat, names] = await Promise.all([
    git(range.worktree, ["diff", "--numstat", "-z", "--no-renames", range.from, to]),
    git(range.worktree, ["diff", "--name-status", "-z", "--no-renames", range.from, to]),
  ]);
  const status = parseNameStatusZ(names);
  const files: DiffFileSummary[] = parseNumstatZ(numstat).map((e) => ({
    path: e.path,
    status: status.get(e.path)?.status ?? "modified",
    additions: e.additions,
    deletions: e.deletions,
  }));
  return files;
}

export async function turnDiffFile(
  range: Extract<TurnRange, { ok: true }>,
  path: string
): Promise<string> {
  const to = await endRef(range);
  return git(range.worktree, ["diff", "--no-renames", range.from, to, "--", path]);
}
