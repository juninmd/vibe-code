import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clampLimit } from "../api/repos";
import { GitService } from "./git-service";

test("diffSummary keeps real paths for renames in subdirs, unicode names, empty and dangling files", async () => {
  const root = await mkdtemp(join(tmpdir(), "vibe-diff-reg-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  try {
    git("init", "--initial-branch=main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.test");
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "a.ts"), "export const a = 1;\nexport const b = 2;\n");
    git("add", ".");
    git("commit", "-m", "seed");
    git("checkout", "-b", "work");
    await mkdir(join(root, "src", "sub"));
    git("mv", "src/a.ts", "src/sub/a.ts");
    await writeFile(join(root, "café.ts"), "x\n");
    git("add", ".");
    git("commit", "-m", "move");
    await writeFile(join(root, "empty.txt"), "");
    await symlink("missing-target", join(root, "dangling"));
    const service = new GitService(join(root, "data"));
    const files = await service.diffSummary("main", "HEAD", { cwd: root, workingTree: true });
    const byPath = new Map(files.map((f) => [f.path, f]));
    expect(byPath.get("src/sub/a.ts")).toMatchObject({ status: "renamed", oldPath: "src/a.ts" });
    expect(byPath.get("café.ts")?.status).toBe("added");
    expect(byPath.get("empty.txt")?.additions).toBe(0);
    expect(byPath.has("dangling")).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("option-like refs never reach git", async () => {
  const service = new GitService(join(tmpdir(), "vibe-diff-reg-data"));
  await expect(service.diffSummary("--output=/tmp/x", "HEAD", { cwd: tmpdir() })).rejects.toThrow(
    "Invalid git ref"
  );
  await expect(
    service.diffFileContent("main", "--output=/tmp/x", "a.ts", { cwd: tmpdir() })
  ).rejects.toThrow("Invalid git ref");
});

test("clampLimit never yields an unbounded or non-positive page size", () => {
  expect(clampLimit("-1")).toBe(50);
  expect(clampLimit("0")).toBe(50);
  expect(clampLimit("abc")).toBe(50);
  expect(clampLimit(undefined)).toBe(50);
  expect(clampLimit("25")).toBe(25);
  expect(clampLimit("100000")).toBe(100);
});
