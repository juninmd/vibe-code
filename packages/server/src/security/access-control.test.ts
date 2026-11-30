import { beforeEach, describe, expect, it } from "bun:test";
import { createDb } from "../db";
import {
  type AccessContext,
  claimUnmappedRepoForWorkspace,
  enforceRepoAccess,
  enforceRunAccess,
  enforceTaskAccess,
  sanitizeRunForExternal,
} from "./access-control";

describe("access-control", () => {
  const db = createDb(":memory:");
  let context: AccessContext;
  let repoId = "";
  let taskId = "";
  let runId = "";

  beforeEach(() => {
    db.raw.exec("DELETE FROM agent_logs");
    db.raw.exec("DELETE FROM agent_runs");
    db.raw.exec("DELETE FROM tasks");
    db.raw.exec("DELETE FROM repositories");
    db.raw.exec("DELETE FROM settings");
    db.raw.exec("DELETE FROM workspaces");

    // Seed workspaces to satisfy foreign key constraints
    db.raw
      .prepare("INSERT INTO workspaces (id, name, slug) VALUES (?, ?, ?)")
      .run("ws-1", "Workspace 1", "workspace-1");
    db.raw
      .prepare("INSERT INTO workspaces (id, name, slug) VALUES (?, ?, ?)")
      .run("ws-2", "Workspace 2", "workspace-2");

    const repo = db.repos.create({ url: `https://github.com/org/repo-${Date.now()}.git` });
    repoId = repo.id;
    const task = db.tasks.create({ title: "Task", repoId: repo.id });
    taskId = task.id;
    const run = db.runs.create(task.id, "claude-code");
    db.runs.updateStatus(run.id, "running", { worktree_path: "/tmp/worktree" });
    runId = run.id;

    context = {
      authEnabled: true,
      userId: "alice",
      workspaceId: "ws-1",
    };
  });

  it("denies repo access when repo is not mapped and legacy fallback is off", () => {
    const decision = enforceRepoAccess(db, context, repoId);
    expect(decision?.status).toBe(403);
    expect(decision?.code).toBe("repo_forbidden");
  });

  it("allows access when repo is mapped to workspace", () => {
    db.raw.prepare("UPDATE repositories SET workspace_id = ? WHERE id = ?").run("ws-1", repoId);
    const decision = enforceRepoAccess(db, context, repoId);
    expect(decision).toBeNull();
  });

  it("claims an unmapped legacy repo for the current workspace", () => {
    expect(claimUnmappedRepoForWorkspace(db, context, repoId)).toBe(true);
    const repo = db.repos.getById(repoId);
    expect(repo?.workspaceId).toBe("ws-1");
    expect(enforceRepoAccess(db, context, repoId)).toBeNull();
  });

  it("does not claim a repo already mapped to another workspace", () => {
    db.raw.prepare("UPDATE repositories SET workspace_id = ? WHERE id = ?").run("ws-2", repoId);
    expect(claimUnmappedRepoForWorkspace(db, context, repoId)).toBe(false);
    const decision = enforceRepoAccess(db, context, repoId);
    expect(decision?.code).toBe("repo_forbidden");
  });

  it("enforces task and run ownership via repo mapping", () => {
    const deniedTask = enforceTaskAccess(db, context, taskId);
    const deniedRun = enforceRunAccess(db, context, runId);
    expect(deniedTask?.code).toBe("repo_forbidden");
    expect(deniedRun?.code).toBe("repo_forbidden");

    db.raw.prepare("UPDATE repositories SET workspace_id = ? WHERE id = ?").run("ws-1", repoId);
    expect(enforceTaskAccess(db, context, taskId)).toBeNull();
    expect(enforceRunAccess(db, context, runId)).toBeNull();
  });

  it("denies a known task id that belongs to another workspace", () => {
    db.raw.prepare("UPDATE repositories SET workspace_id = ? WHERE id = ?").run("ws-2", repoId);
    // Same gate the /ws socket now applies before attaching a terminal.
    expect(enforceTaskAccess(db, context, taskId)?.code).toBe("repo_forbidden");
  });

  it("redacts worktree path from external run serialization by default", () => {
    db.raw.prepare("UPDATE repositories SET workspace_id = ? WHERE id = ?").run("ws-1", repoId);
    const run = db.runs.getById(runId);
    expect(run).not.toBeNull();
    if (!run) return;

    const redacted = sanitizeRunForExternal(db, run);
    expect(redacted.worktreePath).toBeNull();
  });

  it("redacts the worktree path repeated inside the state snapshot", () => {
    const run = db.runs.getById(runId);
    if (!run) throw new Error("missing run fixture");
    const stateSnapshot = JSON.stringify({ phase: "generating", worktreePath: "/srv/data/ws/1" });

    const redacted = sanitizeRunForExternal(db, { ...run, stateSnapshot });
    expect(redacted.stateSnapshot).not.toContain("/srv/data/ws/1");
    expect(JSON.parse(redacted.stateSnapshot ?? "{}")).toEqual({ phase: "generating" });
    // A snapshot that is not an object is passed through untouched.
    expect(sanitizeRunForExternal(db, { ...run, stateSnapshot: "not json" }).stateSnapshot).toBe(
      "not json"
    );
  });
});
