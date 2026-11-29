import { afterEach, describe, expect, it, mock } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../db";
import { GitService } from "../../git/git-service";
import { consumeGrant, findActiveGrant, grantPr } from "../../security/pr-grants";
import { BroadcastHub } from "../../ws/broadcast";
import { ensureGitignoreEntry } from "./executor";
import {
  findRequestedPullRequest,
  publishRemoteSession,
  RemotePullRequestError,
  remoteSessionTitle,
} from "./remote-pr";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function sh(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe", stdout: "pipe" });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "vibe-remote-pr-"));
  roots.push(root);
  const origin = join(root, "origin.git");
  const workspace = join(root, "workspace");
  sh(root, "init", "-q", "--bare", "-b", "main", origin);
  sh(root, "clone", "-q", origin, workspace);
  sh(workspace, "config", "user.email", "t@local");
  sh(workspace, "config", "user.name", "t");
  await writeFile(join(workspace, "README.md"), "hello\n");
  sh(workspace, "add", "-A");
  sh(workspace, "commit", "-qm", "init");
  sh(workspace, "push", "-q", "origin", "HEAD:main");
  sh(workspace, "checkout", "-q", "-b", "vibe-code/abc/session");

  const db = createDb(":memory:");
  const owner = db.workspaces.create({ name: "Remote", slug: "remote" });
  const repo = db.repos.create({ url: "https://github.com/acme/app.git", workspaceId: owner.id });
  db.repos.updateStatus(repo.id, "ready", origin);
  const task = db.tasks.create({
    title: "host-add-dark-mode",
    description: "Add a dark mode toggle\n\nUse CSS variables.",
    repoId: repo.id,
    engine: "opencode",
    model: "opencode-go/glm-5.3#high",
    baseBranch: "main",
    tags: ["remote-session"],
  });
  db.tasks.updateField(task.id, "branch_name", "vibe-code/abc/session");
  const run = db.runs.create(task.id, "opencode");
  db.runs.updateStatus(run.id, "completed", { worktree_path: workspace });

  const git = new GitService(root);
  const createPR = mock(async () => "https://github.com/acme/app/pull/7");
  const findPR = mock(async (): Promise<string | null> => null);
  const deps = {
    db,
    git: {
      commitAll: git.commitAll.bind(git),
      hasCommitsAhead: git.hasCommitsAhead.bind(git),
      push: git.push.bind(git),
      publishEvidence: git.publishEvidence.bind(git),
      createPR,
      findPR,
    },
    hub: new BroadcastHub(db),
    isRunning: () => false,
  };
  const authorize = (target = "main") =>
    grantPr(db, {
      taskId: task.id,
      repoId: repo.id,
      source: "api_request",
      headBranch: "vibe-code/abc/session",
      targetBranch: target,
    });
  return { db, task, repo, workspace, origin, deps, createPR, findPR, authorize };
}

describe("remoteSessionTitle", () => {
  it("uses the first meaningful line of the prompt", () => {
    expect(remoteSessionTitle({ title: "x", description: "\n## Fix login\nmore" })).toBe(
      "Fix login"
    );
    expect(remoteSessionTitle({ title: "fallback", description: "" })).toBe("fallback");
    expect(remoteSessionTitle({ title: "x", description: "a".repeat(100) })).toHaveLength(72);
  });
});

describe("findRequestedPullRequest", () => {
  it("returns the grant recorded by an explicit request once the turn completed", async () => {
    const { db, task, authorize } = await setup();
    const run = db.runs.listByTask(task.id)[0];

    expect(findRequestedPullRequest(db, task.id, run.id)).toBeNull();

    authorize();
    const found = findRequestedPullRequest(db, task.id, run.id);
    expect(found?.task.id).toBe(task.id);
    expect(found?.targetBranch).toBe("main");
    expect(found?.grant.head_branch).toBe("vibe-code/abc/session");
  });

  it("binds a first-message request to the branch the turn created", async () => {
    const { db, task } = await setup();
    const repo = db.repos.getById(task.repoId);
    if (!repo) throw new Error("expected the repository");
    const run = db.runs.listByTask(task.id)[0];
    // The message asked for the PR before the session had a branch.
    db.tasks.updateField(task.id, "branch_name", "");
    grantPr(db, {
      taskId: task.id,
      repoId: repo.id,
      source: "explicit_command",
      headBranch: "",
      targetBranch: "main",
    });
    db.tasks.updateField(task.id, "branch_name", "vibe-code/abc/session");

    const found = findRequestedPullRequest(db, task.id, run.id);
    expect(found?.grant.head_branch).toBe("vibe-code/abc/session");
    expect(found?.grant.source).toBe("explicit_command");
    // The pending row is closed, leaving one active grant bound to the branch.
    expect(
      findActiveGrant(db, task.id, {
        repoId: repo.id,
        headBranch: "",
        targetBranch: "main",
      })
    ).toBeNull();
  });

  it("does not publish from agent output, an unfinished turn or a consumed grant", async () => {
    const { db, task, authorize } = await setup();
    const run = db.runs.listByTask(task.id)[0];
    authorize();

    db.runs.updateStatus(run.id, "failed");
    expect(findRequestedPullRequest(db, task.id, run.id)).toBeNull();
    db.runs.updateStatus(run.id, "completed");

    db.tasks.update(task.id, { tags: [] });
    expect(findRequestedPullRequest(db, task.id, run.id)).toBeNull();
    db.tasks.update(task.id, { tags: ["remote-session"] });

    db.tasks.updateField(task.id, "branch_name", "");
    expect(findRequestedPullRequest(db, task.id, run.id)).toBeNull();
    db.tasks.updateField(task.id, "branch_name", "vibe-code/abc/session");

    const found = findRequestedPullRequest(db, task.id, run.id);
    if (!found) throw new Error("expected the explicit request to be found");
    consumeGrant(db, found.grant.id);
    expect(findRequestedPullRequest(db, task.id, run.id)).toBeNull();
  });
});

describe("publishRemoteSession", () => {
  it("commits the session work, pushes the branch and opens the PR once", async () => {
    const { db, task, workspace, origin, deps, createPR, authorize } = await setup();
    await writeFile(join(workspace, "theme.css"), ":root { --bg: #000; }\n");

    authorize();
    const first = await publishRemoteSession(task.id, {}, deps);
    expect(first).toEqual({
      prUrl: "https://github.com/acme/app/pull/7",
      branch: "vibe-code/abc/session",
      created: true,
    });
    expect(sh(origin, "log", "-1", "--format=%s", "vibe-code/abc/session")).toBe(
      "Add a dark mode toggle"
    );
    const [, , branch, title, body, base] = createPR.mock.calls[0] as unknown as string[];
    expect([branch, title, base]).toEqual([
      "vibe-code/abc/session",
      "Add a dark mode toggle",
      "main",
    ]);
    expect(body).toContain("opencode · opencode-go/glm-5.3");
    // Reviewers are told when a session left no proof behind.
    expect(body).toContain("_No evidence captured in this session._");
    expect(db.tasks.getById(task.id)?.prUrl).toBe("https://github.com/acme/app/pull/7");

    // A later turn adds more work: the same PR is updated, not duplicated.
    await writeFile(join(workspace, "toggle.ts"), "export const dark = true;\n");
    authorize();
    const second = await publishRemoteSession(task.id, { title: "Wire the toggle" }, deps);
    expect(second.created).toBe(false);
    expect(createPR).toHaveBeenCalledTimes(1);
    expect(sh(origin, "log", "-1", "--format=%s", "vibe-code/abc/session")).toBe("Wire the toggle");

    // Without an explicit title, the update commit names the latest request.
    const run = db.runs.listByTask(task.id)[0];
    db.logs.create(run.id, "stdin", "Add a keyboard shortcut");
    await writeFile(join(workspace, "shortcut.ts"), "export const key = 'd';\n");
    authorize();
    await publishRemoteSession(task.id, {}, deps);
    expect(sh(origin, "log", "-1", "--format=%s", "vibe-code/abc/session")).toBe(
      "Add a keyboard shortcut"
    );
  }, 20_000);

  it("puts the agent's evidence in the PR body and keeps screenshots out of the diff", async () => {
    const { task, workspace, origin, deps, createPR, authorize } = await setup();
    await writeFile(join(workspace, "theme.css"), ":root { --bg: #000; }\n");
    const evidence = join(workspace, ".vibe-code", "evidence");
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, "EVIDENCE.md"), "# Evidence\n\n`bun test` → 3 pass, 0 fail\n");
    await writeFile(join(evidence, "home.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    // A link dressed as a screenshot must not publish the file it points at.
    await writeFile(join(workspace, "..", "server.db"), "private");
    await symlink(join(workspace, "..", "server.db"), join(evidence, "leak.png"));

    authorize();
    await publishRemoteSession(task.id, {}, deps);

    const body = (createPR.mock.calls[0] as unknown as string[])[4];
    const sha = sh(origin, "rev-parse", "refs/vibe-code/evidence/vibe-code/abc/session");
    expect(body).toContain("## Evidence\n\n`bun test` → 3 pass, 0 fail");
    expect(body).toContain(
      `![home.png](https://github.com/acme/app/blob/${sha}/home.png?raw=true)`
    );
    expect(sh(origin, "ls-tree", "--name-only", sha)).toBe("home.png");
    // The PR branch itself never carries the screenshots.
    expect(sh(origin, "ls-tree", "-r", "--name-only", "vibe-code/abc/session")).not.toContain(
      "home.png"
    );
  });

  it("refuses when there is nothing to publish", async () => {
    const { task, deps, authorize } = await setup();
    authorize();
    await expect(publishRemoteSession(task.id, {}, deps)).rejects.toMatchObject({
      code: "nothing_to_publish",
    });
  });

  it("refuses to publish without an explicit grant", async () => {
    const { task, workspace, deps } = await setup();
    await writeFile(join(workspace, "theme.css"), ":root { --bg: #000; }\n");
    const error = await publishRemoteSession(task.id, {}, deps).catch((e) => e);
    expect(error).toBeInstanceOf(RemotePullRequestError);
    expect(error.code).toBe("no_grant");
  });

  it("reconciles an existing PR by repo/head/base instead of opening a duplicate", async () => {
    const { task, workspace, deps, createPR, findPR, authorize, db } = await setup();
    await writeFile(join(workspace, "theme.css"), ":root { --bg: #000; }\n");
    findPR.mockResolvedValueOnce("https://github.com/acme/app/pull/7");

    authorize();
    const result = await publishRemoteSession(task.id, {}, deps);

    expect(result).toEqual({
      prUrl: "https://github.com/acme/app/pull/7",
      branch: "vibe-code/abc/session",
      created: false,
    });
    expect(createPR).not.toHaveBeenCalled();
    expect(findPR).toHaveBeenCalledWith(
      workspace,
      "https://github.com/acme/app.git",
      "vibe-code/abc/session",
      "main"
    );
    expect(db.tasks.getById(task.id)?.prUrl).toBe("https://github.com/acme/app/pull/7");
  });

  it("refuses while a turn is running", async () => {
    const { task, deps } = await setup();
    const error = await publishRemoteSession(task.id, {}, { ...deps, isRunning: () => true }).catch(
      (e) => e
    );
    expect(error).toBeInstanceOf(RemotePullRequestError);
    expect(error.code).toBe("invalid_state");
  });

  it("refuses with invalid_state when worktreePath exists on disk without .git", async () => {
    const { task, workspace, deps, authorize } = await setup();
    authorize();
    const { rm } = await import("node:fs/promises");
    await rm(join(workspace, ".git"), { recursive: true, force: true });
    const error = await publishRemoteSession(task.id, {}, deps).catch((e) => e);
    expect(error).toBeInstanceOf(RemotePullRequestError);
    expect(error.code).toBe("invalid_state");
  });
});

describe("ensureGitignoreEntry", () => {
  it("hides session files from status in a linked worktree, where .git is a file", async () => {
    const { workspace } = await setup();
    const root = join(workspace, "..");
    const linked = join(root, "linked");
    sh(workspace, "worktree", "add", "-q", linked);
    await mkdir(join(linked, ".vibe-code", "evidence"), { recursive: true });
    await writeFile(join(linked, ".vibe-code", "evidence", "shot.png"), "x");
    expect(sh(linked, "status", "--porcelain")).toContain(".vibe-code/");
    await ensureGitignoreEntry(linked, ".vibe-code/");
    await ensureGitignoreEntry(linked, ".vibe-code/");
    expect(sh(linked, "status", "--porcelain")).toBe("");
  });
});
