import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureCheckpoint } from "./checkpoints";
import { turnDiffFile, turnDiffSummary } from "./turn-diff";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function sh(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
  return out.trim();
}

describe("turn diff", () => {
  it("shows only what one turn changed, including new files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vibe-turn-"));
    roots.push(dir);
    await sh(dir, "init", "-q");
    await sh(dir, "config", "user.email", "t@t.t");
    await sh(dir, "config", "user.name", "t");
    await writeFile(join(dir, "a.txt"), "one\n");
    await sh(dir, "add", ".");
    await sh(dir, "commit", "-qm", "init");

    const turn1 = await captureCheckpoint(dir);
    await writeFile(join(dir, "a.txt"), "one\ntwo\n");
    const turn2 = await captureCheckpoint(dir);
    await writeFile(join(dir, "b.txt"), "new\n");

    const first = { ok: true as const, worktree: dir, from: turn1, to: turn2 };
    const second = { ok: true as const, worktree: dir, from: turn2, to: null };

    expect(await turnDiffSummary(first)).toEqual([
      { path: "a.txt", status: "modified", additions: 1, deletions: 0 },
    ]);
    expect(await turnDiffSummary(second)).toEqual([
      { path: "b.txt", status: "added", additions: 1, deletions: 0 },
    ]);
    expect(await turnDiffFile(second, "b.txt")).toContain("+new");
  }, 30_000);
});
