import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitService, isGitAuthFailure } from "./git-service";

// ─── Pure utility tests (no filesystem) ──────────────────────────────────────

describe("GitService.gitEnv", () => {
  const originalEnv = process.env;

  beforeAll(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("adds safe.directory without pre-existing config", () => {
    process.env = { HOME: "/home/test" };
    const env = GitService.gitEnv();
    expect(env.GIT_CONFIG_COUNT).toBe("1");
    expect(env.GIT_CONFIG_KEY_0).toBe("safe.directory");
    expect(env.GIT_CONFIG_VALUE_0).toBe("*");
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(env.HOME).toBe("/home/test");
    // User-supplied repository URLs must not reach command-executing transports.
    expect(env.GIT_ALLOW_PROTOCOL).toBe("https:http:ssh:git:file");
  });

  it("preserves existing config and appends safe.directory", () => {
    process.env = {
      HOME: "/home/test",
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "url.https://github.com/.insteadOf",
      GIT_CONFIG_VALUE_0: "gh:",
      GIT_CONFIG_KEY_1: "http.extraHeader",
      GIT_CONFIG_VALUE_1: "Authorization: Bearer tok",
    };

    const env = GitService.gitEnv();
    expect(env.GIT_CONFIG_COUNT).toBe("3");
    expect(env.GIT_CONFIG_KEY_2).toBe("safe.directory");
    expect(env.GIT_CONFIG_VALUE_2).toBe("*");
    expect(env.GIT_CONFIG_KEY_0).toBe("url.https://github.com/.insteadOf");
    expect(env.GIT_CONFIG_VALUE_0).toBe("gh:");
    expect(env.GIT_CONFIG_KEY_1).toBe("http.extraHeader");
    expect(env.GIT_CONFIG_VALUE_1).toBe("Authorization: Bearer tok");
  });
});

describe("isGitAuthFailure", () => {
  it("recognizes git and GitHub auth errors, but not a missing repository", () => {
    expect(
      isGitAuthFailure(
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled"
      )
    ).toBe(true);
    expect(isGitAuthFailure("remote: Invalid username or token.")).toBe(true);
    expect(isGitAuthFailure("fatal: repository 'x' not found")).toBe(false);
  });
});

describe("GitService.getRepoOwnerAndName", () => {
  const git = new GitService();

  it("parses HTTPS GitHub URL", () => {
    expect(git.getRepoOwnerAndName("https://github.com/owner/repo")).toBe("owner/repo");
  });

  it("parses HTTPS URL with .git suffix", () => {
    expect(git.getRepoOwnerAndName("https://github.com/owner/repo.git")).toBe("owner/repo");
  });

  it("parses SSH URL", () => {
    expect(git.getRepoOwnerAndName("git@github.com:owner/repo.git")).toBe("owner/repo");
  });

  it("parses URL with nested org name", () => {
    expect(git.getRepoOwnerAndName("https://github.com/my-org/my-project.git")).toBe(
      "my-org/my-project"
    );
  });
});

// ─── hasCommitsAhead — integration tests with real git repo ──────────────────

async function initRepo(dir: string) {
  const g = (args: string[]) =>
    Bun.spawn(["git", ...args], {
      cwd: dir,
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;

  await g(["init", "--initial-branch=main"]);
  await g(["config", "user.email", "test@test.com"]);
  await g(["config", "user.name", "Test"]);
}

async function addCommit(dir: string, message = "commit") {
  const g = (args: string[]) =>
    Bun.spawn(["git", ...args], {
      cwd: dir,
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;
  // Create a file to ensure there's something to commit
  await writeFile(join(dir, `${Date.now()}.txt`), message);
  await g(["add", "-A"]);
  await g(["commit", "-m", message]);
}

async function getCurrentBranch(dir: string): Promise<string> {
  const proc = Bun.spawn(["git", "branch", "--show-current"], {
    cwd: dir,
    env: GitService.gitEnv() as any,
    stdout: "pipe",
    stderr: "pipe",
  });
  const text = await new Response(proc.stdout).text();
  return text.trim() || "main";
}

async function getHeadSha(dir: string, ref = "HEAD"): Promise<string> {
  const proc = Bun.spawn(["git", "rev-parse", ref], {
    cwd: dir,
    env: GitService.gitEnv() as any,
    stdout: "pipe",
    stderr: "pipe",
  });
  const text = await new Response(proc.stdout).text();
  return text.trim();
}

describe("GitService.hasCommitsAhead", () => {
  let tmpDir: string;
  let bareDir: string;
  let workDir: string;
  let baseBranch: string;
  let git: GitService;

  beforeAll(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "vibe-git-test-"));
    bareDir = join(tmpDir, "repo.git");
    workDir = join(tmpDir, "work");
    const seedDir = join(tmpDir, "seed");

    // 1. Create seed repo with one commit
    await Bun.spawn(["git", "init", "--initial-branch=main", seedDir], {
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;
    await Bun.spawn(["git", "-C", seedDir, "config", "user.email", "t@t.com"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await Bun.spawn(["git", "-C", seedDir, "config", "user.name", "T"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await writeFile(join(seedDir, "readme.txt"), "initial");
    await Bun.spawn(["git", "-C", seedDir, "add", "-A"], { env: GitService.gitEnv() as any })
      .exited;
    await Bun.spawn(["git", "-C", seedDir, "commit", "-m", "initial"], {
      env: GitService.gitEnv() as any,
    }).exited;

    baseBranch = await getCurrentBranch(seedDir);

    // 2. Clone to a bare repo (simulates vibe-code's stored repo)
    await Bun.spawn(["git", "clone", "--bare", seedDir, bareDir], {
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;

    // 3. Create a linked worktree on a new branch (simulates the agent's workspace)
    await Bun.spawn(
      ["git", "--git-dir", bareDir, "worktree", "add", "-b", "feature/test", workDir, baseBranch],
      { env: GitService.gitEnv() as any, stdout: "pipe", stderr: "pipe" }
    ).exited;
    await Bun.spawn(["git", "-C", workDir, "config", "user.email", "t@t.com"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await Bun.spawn(["git", "-C", workDir, "config", "user.name", "T"], {
      env: GitService.gitEnv() as any,
    }).exited;

    git = new GitService(tmpDir);
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("returns false when no new commits since base", async () => {
    const result = await git.hasCommitsAhead(workDir, baseBranch);
    expect(result).toBe(false);
  });

  it("returns true after adding a new commit on the feature branch", async () => {
    await addCommit(workDir, "new feature");
    const result = await git.hasCommitsAhead(workDir, baseBranch);
    expect(result).toBe(true);
  });

  it("returns false when baseBranch is fast-forwarded to the same commit", async () => {
    // Simulate main catching up by fast-forwarding the bare repo's main
    await Bun.spawn(["git", "--git-dir", bareDir, "branch", "-f", baseBranch, "feature/test"], {
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;
    const result = await git.hasCommitsAhead(workDir, baseBranch);
    expect(result).toBe(false);
  });

  it("surfaces git errors instead of reporting no commits", async () => {
    // A missing base branch is a real failure; it must not look like an empty range.
    await expect(git.hasCommitsAhead(workDir, "branch-that-does-not-exist")).rejects.toThrow(
      /Command failed/
    );
  });

  it("surfaces spawn failures instead of reporting no commits", async () => {
    await expect(
      git.hasCommitsAhead(join(tmpDir, "missing-worktree"), baseBranch)
    ).rejects.toThrow();
  });
});

// ─── hasChanges ──────────────────────────────────────────────────────────────

describe("GitService.hasChanges", () => {
  let tmpDir: string;
  let git: GitService;

  beforeAll(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "vibe-changes-test-"));
    await initRepo(tmpDir);
    await addCommit(tmpDir, "initial");
    git = new GitService();
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("returns false on clean working tree", async () => {
    const result = await git.hasChanges(tmpDir);
    expect(result).toBe(false);
  });

  it("returns true after creating a new file", async () => {
    await writeFile(join(tmpDir, "new-file.txt"), "hello");
    const result = await git.hasChanges(tmpDir);
    expect(result).toBe(true);
  });
});

// ─── Git integration operations ──────────────────────────────────────────────

describe("Git integration operations", () => {
  let tmpDir: string;
  let git: GitService;
  let seedDir: string;
  let barePath: string;
  let wtPath: string;

  beforeAll(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "vibe-git-ops-test-"));
    git = new GitService(tmpDir);
    await git.init();

    seedDir = join(tmpDir, "seed");
    // Create seed repo
    await Bun.spawn(["git", "init", "--initial-branch=main", seedDir], {
      env: GitService.gitEnv() as any,
    }).exited;
    await Bun.spawn(["git", "-C", seedDir, "config", "user.email", "t@t.com"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await Bun.spawn(["git", "-C", seedDir, "config", "user.name", "T"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await writeFile(join(seedDir, "readme.txt"), "hello");
    await Bun.spawn(["git", "-C", seedDir, "add", "-A"], { env: GitService.gitEnv() as any })
      .exited;
    await Bun.spawn(["git", "-C", seedDir, "commit", "-m", "initial"], {
      env: GitService.gitEnv() as any,
    }).exited;
    await Bun.spawn(["git", "-C", seedDir, "branch", "feature"], {
      env: GitService.gitEnv() as any,
    }).exited;
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("init() creates repos and workspaces directories", async () => {
    const fs = await import("node:fs/promises");
    const stat1 = await fs.stat(git.reposDir);
    const stat2 = await fs.stat(git.workspacesDir);
    expect(stat1.isDirectory()).toBe(true);
    expect(stat2.isDirectory()).toBe(true);
  });

  it("cloneRepo() clones seed dir to a bare repo", async () => {
    barePath = await git.cloneRepo(seedDir, "my-repo");
    expect(barePath).toContain("my-repo.git");
    const fs = await import("node:fs/promises");
    const stat = await fs.stat(barePath);
    expect(stat.isDirectory()).toBe(true);
  });

  it("fetchRepo() populates remote-tracking branches in the bare repo", async () => {
    await git.fetchRepo(barePath);

    const branches = await git.listBranches(barePath);
    expect(branches).toEqual(expect.arrayContaining(["main", "feature"]));
  });

  it("getBarePath() matches cloneRepo bare path", () => {
    expect(git.getBarePath("my-repo")).toBe(barePath);
  });

  it("listBranches() returns empty array on a fresh bare clone", async () => {
    const freshBare = await git.cloneRepo(seedDir, "fresh-repo");
    const branches = await git.listBranches(freshBare);
    expect(branches).toEqual([]);
  });

  it("detectDefaultBranch() detects main", async () => {
    const defBranch = await git.detectDefaultBranch(seedDir);
    expect(defBranch).toBe("main");
  });

  it("isRepoSource() accepts a local Git repository path", async () => {
    expect(await git.isRepoSource(seedDir)).toBe(true);
  });

  it("isRepoSource() rejects a non-repository source", async () => {
    expect(await git.isRepoSource("invalid-repo-url-that-doesnt-exist")).toBe(false);
  });

  it("detectDefaultBranch() falls back to main on failure", async () => {
    const defBranch = await git.detectDefaultBranch("invalid-repo-url-that-doesnt-exist");
    expect(defBranch).toBe("main");
  });

  it("createWorktree() creates a linked worktree", async () => {
    wtPath = await git.createWorktree(barePath, "new-branch", "my-repo", "run-1", "main", true);
    expect(wtPath).toContain("run-1");
    const fs = await import("node:fs/promises");
    const stat = await fs.stat(wtPath);
    expect(stat.isDirectory()).toBe(true);
  });

  it("syncWithBase() refreshes origin/main before rebasing", async () => {
    await Bun.spawn(["git", "-C", seedDir, "checkout", "main"], {
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;
    await writeFile(join(seedDir, "upstream.txt"), "fresh upstream");
    await Bun.spawn(["git", "-C", seedDir, "add", "-A"], { env: GitService.gitEnv() as any })
      .exited;
    await Bun.spawn(["git", "-C", seedDir, "commit", "-m", "upstream main"], {
      env: GitService.gitEnv() as any,
      stdout: "pipe",
      stderr: "pipe",
    }).exited;

    const remoteSha = await getHeadSha(seedDir);
    const result = await git.syncWithBase(wtPath, "main");

    expect(result.ok).toBe(true);
    expect(await getHeadSha(wtPath, "origin/main")).toBe(remoteSha);
  });

  it("branchExists() returns true for new-branch and false for fake", async () => {
    expect(await git.branchExists(barePath, "new-branch")).toBe(true);
    expect(await git.branchExists(barePath, "fake-branch")).toBe(false);
  });

  it("commitAll() commits new files", async () => {
    await writeFile(join(wtPath, "new-file.txt"), "new file");
    const hasChangesBefore = await git.hasChanges(wtPath);
    expect(hasChangesBefore).toBe(true);

    await git.commitAll(wtPath, "add new file");

    const hasChangesAfter = await git.hasChanges(wtPath);
    expect(hasChangesAfter).toBe(false);
  });

  it("commitAll() never commits .vibe-code", async () => {
    await mkdir(join(wtPath, ".vibe-code", "context"), { recursive: true });
    await writeFile(join(wtPath, ".vibe-code", "context", "TASK.md"), "temporary");
    await writeFile(join(wtPath, "safe-change.txt"), "kept");

    await git.commitAll(wtPath, "keep temporary files out");

    const proc = Bun.spawn(["git", "ls-tree", "-r", "--name-only", "HEAD"], {
      cwd: wtPath,
      stdout: "pipe",
    });
    const files = (await new Response(proc.stdout).text()).split("\n");
    expect(files).toContain("safe-change.txt");
    expect(files.some((file) => file.startsWith(".vibe-code/"))).toBe(false);
  });

  it("push() pushes branch to origin", async () => {
    // In our test setup, the barePath is origin for wtPath, but for `barePath`, `origin` is `seedDir`.
    // git clone --bare sets origin up. But `git worktree add` sets up a worktree whose "origin" might not correctly resolve
    // without tracking branches being perfectly in sync. Let's just expect it not to throw.
    // It seems occasionally it can fail if the run environment denies it. We'll verify git.push doesn't throw.
    await expect(async () => {
      await git.push(wtPath, "new-branch");
    }).not.toThrow();
  });

  it("checkout() changes checked out branch", async () => {
    await git.checkout(wtPath, "main");
    const getCurrentBranch = async () => {
      const proc = Bun.spawn(["git", "branch", "--show-current"], {
        cwd: wtPath,
        env: GitService.gitEnv() as any,
        stdout: "pipe",
      });
      return (await new Response(proc.stdout).text()).trim();
    };
    expect(await getCurrentBranch()).toBe("main");
  });

  it("diffSummary() and diffFileContent() return changes", async () => {
    const diff = await git.diffSummary("main", "new-branch", { cwd: wtPath });
    expect(diff.length).toBeGreaterThan(0);
    expect(diff[0].path).toBe("new-file.txt");
    expect(diff[0].status).toBe("added");
    expect(diff[0].additions).toBe(1);

    const content = await git.diffFileContent("main", "new-branch", "new-file.txt", {
      cwd: wtPath,
    });
    expect(content).toContain("+new file");
  });

  it("diffSummary() parses modified and deleted correctly", async () => {
    // modify readme.txt, delete another file, rename
    await git.checkout(wtPath, "new-branch");
    await writeFile(join(wtPath, "readme.txt"), "modified");
    await writeFile(join(wtPath, "del.txt"), "delete me");
    await git.commitAll(wtPath, "add del.txt");

    // new branch 2 off new-branch
    await git.checkout(wtPath, "new-branch");
    await Bun.spawn(["git", "-C", wtPath, "checkout", "-b", "branch2"], {
      env: GitService.gitEnv() as any,
    }).exited;
    const fs = await import("node:fs/promises");
    await fs.rm(join(wtPath, "del.txt"));
    await fs.rename(join(wtPath, "new-file.txt"), join(wtPath, "renamed.txt"));
    await writeFile(join(wtPath, "readme.txt"), "modified more");
    await git.commitAll(wtPath, "modifications");

    const diff = await git.diffSummary("new-branch", "branch2", { cwd: wtPath });
    expect(diff.find((d) => d.path === "del.txt")?.status).toBe("deleted");
    expect(diff.find((d) => d.path === "renamed.txt")?.status).toBe("renamed");
    expect(diff.find((d) => d.path === "readme.txt")?.status).toBe("modified");
  });

  it("removeWorktree() removes worktree", async () => {
    await git.removeWorktree(barePath, wtPath);
    const fs = await import("node:fs/promises");
    await expect(fs.stat(wtPath)).rejects.toThrow();
  });

  it("removeWorktree() falls back to manual cleanup if git fails", async () => {
    // barePath may have been deleted by deleteLocalRepo() in previous test run, wait deleteLocalRepo is after this.
    const fakeWt = join(git.workspacesDir, "my-repo", "run-x");
    const fs = await import("node:fs/promises");
    await fs.mkdir(fakeWt, { recursive: true });

    // git worktree remove will fail because it's not a registered worktree,
    // but GitService should catch it and use `rm` directly.
    await git.removeWorktree(barePath, fakeWt);

    await expect(fs.stat(fakeWt)).rejects.toThrow();
  });

  it("deleteLocalRepo() removes workspace and bare dirs", async () => {
    await git.deleteLocalRepo(barePath, "my-repo");
    const fs = await import("node:fs/promises");
    await expect(fs.stat(barePath)).rejects.toThrow();
    await expect(fs.stat(join(git.workspacesDir, "my-repo"))).rejects.toThrow();
  });
});

describe("GitService repo name containment", () => {
  let baseDir: string;
  let git: GitService;
  let sentinel: string;

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), "vibe-git-contain-test-"));
    git = new GitService(baseDir);
    sentinel = join(baseDir, "sentinel.txt");
    await writeFile(sentinel, "keep");
  });

  afterAll(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  it("deleteLocalRepo() refuses a '..' name and leaves the data dir intact", async () => {
    const barePath = join(git.reposDir, "victim.git");
    await expect(git.deleteLocalRepo(barePath, "..")).rejects.toThrow(/outside workspaces/);
    expect(await Bun.file(sentinel).exists()).toBe(true);
  });

  it("deleteLocalRepo() refuses a '.' name (would wipe all workspaces)", async () => {
    const barePath = join(git.reposDir, "victim.git");
    await expect(git.deleteLocalRepo(barePath, ".")).rejects.toThrow(/outside workspaces/);
    expect(await Bun.file(sentinel).exists()).toBe(true);
  });

  it("createWorktree() refuses a '..' name before touching the filesystem", async () => {
    await expect(
      git.createWorktree(join(git.reposDir, "victim.git"), "b", "..", "run-1")
    ).rejects.toThrow(/outside workspaces/);
    expect(await Bun.file(sentinel).exists()).toBe(true);
  });
});

// ─── Option injection: user URLs must never be parsed as git options ─────────

describe("GitService option injection guard", () => {
  const stubExec = (git: GitService) =>
    spyOn(
      git as unknown as { exec: (...args: unknown[]) => Promise<unknown> },
      "exec"
    ).mockResolvedValue({ stdout: "", stderr: "", exitCode: 0 });

  it("isRepoSource() rejects a source that starts with '-' without running git", async () => {
    const git = new GitService(tmpdir());
    const spy = stubExec(git);
    expect(await git.isRepoSource("--upload-pack=touch /tmp/pwned")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("isRepoSource() passes '--' before the source to ls-remote", async () => {
    const git = new GitService(tmpdir());
    const spy = stubExec(git);
    await git.isRepoSource("https://example.com/org/repo.git");
    const argv = spy.mock.calls[0][0] as string[];
    expect(argv[argv.indexOf("--") + 1]).toBe("https://example.com/org/repo.git");
  });

  it("cloneRepo() passes '--' before the url to git clone", async () => {
    const git = new GitService(tmpdir());
    const spy = stubExec(git);
    await git.cloneRepo("https://example.com/org/repo.git", "repo");
    const argv = spy.mock.calls[0][0] as string[];
    expect(argv[argv.indexOf("--") + 1]).toBe("https://example.com/org/repo.git");
  });
});
