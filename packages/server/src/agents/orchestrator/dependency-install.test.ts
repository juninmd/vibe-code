import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { access, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectInstallPlan,
  type InstallPlan,
  installDependencies,
  isWorkspaceRepo,
  sharedEnvDir,
} from "./dependency-install";

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vibe-deps-"));
  tempDirs.push(dir);
  return dir;
}

async function planFor(worktree: string): Promise<InstallPlan> {
  const plan = await detectInstallPlan(worktree);
  if (!plan) throw new Error("expected a lockfile plan");
  return plan;
}

function mockSpawn(afterStart: (cwd: string) => Promise<void> = async () => {}) {
  return spyOn(Bun, "spawn").mockImplementation(((_command: string[], options: { cwd: string }) => {
    return {
      exited: (async () => {
        await afterStart(options.cwd);
        return 0;
      })(),
      stdout: new Blob([]).stream(),
      stderr: new Blob([]).stream(),
    } as never;
  }) as never);
}

afterEach(async () => {
  mock.restore();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("shared dependency environment", () => {
  it("reuses the prepared node_modules when the lockfile matches", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "lock-v1");

    const bare = await tempDir();
    const plan = await planFor(worktree);
    const env = await sharedEnvDir(bare, worktree, plan);
    await mkdir(join(env, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(env, "node_modules", "pkg", "index.js"), "prepared");
    await writeFile(join(env, ".ready"), "");

    const spawn = mockSpawn();
    await installDependencies(worktree, () => {}, { barePath: bare });

    expect(spawn).not.toHaveBeenCalled();
    expect((await lstat(join(worktree, "node_modules"))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(worktree, "node_modules", "pkg", "index.js"), "utf8")).toBe(
      "prepared"
    );
  });

  it("installs once and keeps the environment under the bare repository", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "lock-v2");

    const bare = await tempDir();
    const spawn = mockSpawn(async (cwd) => {
      await mkdir(join(cwd, "node_modules", "pkg"), { recursive: true });
      await writeFile(join(cwd, "node_modules", "pkg", "index.js"), "installed");
    });
    const logs: string[] = [];
    await installDependencies(worktree, (line) => logs.push(line), { barePath: bare });

    expect(spawn).toHaveBeenCalled();
    const plan = await planFor(worktree);
    const env = await sharedEnvDir(bare, worktree, plan);
    expect((await lstat(join(env, "node_modules"))).isDirectory()).toBe(true);
    expect((await lstat(join(env, ".ready"))).isFile()).toBe(true);
    expect((await lstat(join(worktree, "node_modules"))).isSymbolicLink()).toBe(true);
    expect(logs.join("\n")).toContain("Prepared environment saved");
  });

  it("uses only the download cache for monorepos", async () => {
    const worktree = await tempDir();
    await writeFile(
      join(worktree, "package.json"),
      JSON.stringify({ workspaces: ["packages/*"], scripts: {} })
    );
    await writeFile(join(worktree, "bun.lock"), "lock-v3");

    const bare = await tempDir();
    const spawn = mockSpawn(async (cwd) => {
      await mkdir(join(cwd, "node_modules"));
    });
    await installDependencies(worktree, () => {}, { barePath: bare });

    expect(await isWorkspaceRepo(worktree)).toBe(true);
    expect((await lstat(join(worktree, "node_modules"))).isDirectory()).toBe(true);
    const command = (spawn as unknown as { mock: { calls: [string[]][] } }).mock.calls[0][0];
    expect(command.some((arg) => arg.startsWith("--cache-dir="))).toBe(true);
    const plan = await planFor(worktree);
    const env = await sharedEnvDir(bare, worktree, plan);
    await expect(access(join(env, ".ready"))).rejects.toThrow();
  });

  it("keys the environment by the lockfile content", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "first");
    const plan = await planFor(worktree);
    const first = await sharedEnvDir("/bare", worktree, plan);

    await writeFile(join(worktree, "bun.lock"), "second");
    const second = await sharedEnvDir("/bare", worktree, plan);
    expect(first).not.toBe(second);
  });
});
