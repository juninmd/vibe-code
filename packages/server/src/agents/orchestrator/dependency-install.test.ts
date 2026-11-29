import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { access, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectInstallPlan,
  envDirFor,
  environmentKey,
  type InstallPlan,
  installDependencies,
  isWorkspaceRepo,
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
  it("reuses the prepared node_modules when the key matches", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "lock-v1");

    const bare = await tempDir();
    const plan = await planFor(worktree);
    const { keyHash } = await environmentKey(worktree, plan, "repo");
    const env = envDirFor(bare, keyHash);
    await mkdir(join(env, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(env, "node_modules", "pkg", "index.js"), "prepared");
    await writeFile(join(env, ".ready"), "");

    const spawn = mockSpawn();
    const outcome = await installDependencies(worktree, () => {}, {
      barePath: bare,
      repoName: "repo",
    });

    expect(spawn).not.toHaveBeenCalled();
    expect(outcome?.reused).toBe(true);
    expect(outcome?.path).toBe(env);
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
    const outcome = await installDependencies(worktree, (line) => logs.push(line), {
      barePath: bare,
      repoName: "repo",
    });

    expect(spawn).toHaveBeenCalled();
    expect(outcome?.status).toBe("ready");
    expect(outcome?.reused).toBe(false);
    const plan = await planFor(worktree);
    const { keyHash } = await environmentKey(worktree, plan, "repo");
    const env = envDirFor(bare, keyHash);
    expect((await lstat(join(env, "node_modules"))).isDirectory()).toBe(true);
    expect((await lstat(join(env, ".ready"))).isFile()).toBe(true);
    expect((await lstat(join(env, "environment.json"))).isFile()).toBe(true);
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
    const outcome = await installDependencies(worktree, () => {}, {
      barePath: bare,
      repoName: "repo",
    });

    expect(await isWorkspaceRepo(worktree)).toBe(true);
    expect(outcome).toBeNull();
    expect((await lstat(join(worktree, "node_modules"))).isDirectory()).toBe(true);
    const command = (spawn as unknown as { mock: { calls: [string[]][] } }).mock.calls[0][0];
    expect(command.some((arg) => arg.startsWith("--cache-dir="))).toBe(true);
  });

  it("keys the environment by repo, base image and lockfile content", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "first");
    const plan = await planFor(worktree);
    const previous = process.env.VIBE_ENV_BASE_IMAGE;
    process.env.VIBE_ENV_BASE_IMAGE = "image-a";
    try {
      const first = (await environmentKey(worktree, plan, "repo")).keyHash;
      const otherRepo = (await environmentKey(worktree, plan, "other")).keyHash;
      expect(first).not.toBe(otherRepo);

      await writeFile(join(worktree, "bun.lock"), "second");
      const second = (await environmentKey(worktree, plan, "repo")).keyHash;
      expect(first).not.toBe(second);

      process.env.VIBE_ENV_BASE_IMAGE = "image-b";
      const otherImage = (await environmentKey(worktree, plan, "repo")).keyHash;
      expect(second).not.toBe(otherImage);
    } finally {
      if (previous === undefined) delete process.env.VIBE_ENV_BASE_IMAGE;
      else process.env.VIBE_ENV_BASE_IMAGE = previous;
    }
  });

  it("adopts a complete legacy environment keyed only by lockfile", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "legacy");

    const bare = await tempDir();
    const plan = await planFor(worktree);
    const { keyHash, legacyHash } = await environmentKey(worktree, plan, "repo");
    const legacy = join(bare, "vibe-deps", `bun.lock-${legacyHash}`);
    await mkdir(join(legacy, "node_modules"), { recursive: true });
    await writeFile(join(legacy, "node_modules", "marker"), "legacy");
    await writeFile(join(legacy, ".ready"), "");

    const spawn = mockSpawn();
    const outcome = await installDependencies(worktree, () => {}, {
      barePath: bare,
      repoName: "repo",
    });

    expect(spawn).not.toHaveBeenCalled();
    expect(outcome?.reused).toBe(true);
    expect(outcome?.path).toBe(envDirFor(bare, keyHash));
    expect((await lstat(join(worktree, "node_modules"))).isSymbolicLink()).toBe(true);
  });

  it("does not promote an environment when the install fails", async () => {
    const worktree = await tempDir();
    await writeFile(join(worktree, "package.json"), JSON.stringify({ scripts: {} }));
    await writeFile(join(worktree, "bun.lock"), "broken");

    const bare = await tempDir();
    spyOn(Bun, "spawn").mockImplementation(
      () =>
        ({
          exited: Promise.resolve(1),
          stdout: new Blob([]).stream(),
          stderr: new Blob(["failed"]).stream(),
        }) as never
    );

    const outcome = await installDependencies(worktree, () => {}, {
      barePath: bare,
      repoName: "repo",
    });

    expect(outcome?.status).toBe("failed");
    expect(outcome?.errorMessage).toContain("install exited 1");
    const plan = await planFor(worktree);
    const { keyHash } = await environmentKey(worktree, plan, "repo");
    await expect(access(join(envDirFor(bare, keyHash), ".ready"))).rejects.toThrow();
  });
});
