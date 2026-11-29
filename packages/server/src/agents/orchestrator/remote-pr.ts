import { access } from "node:fs/promises";
import { join } from "node:path";
import { REMOTE_SESSION_TAG, type Task } from "@vibe-code/shared";
import type { Db } from "../../db";
import type { GitService } from "../../git/git-service";
import {
  consumeGrant,
  findActiveGrant,
  grantPr,
  type PrGrantRow,
  revokeGrant,
} from "../../security/pr-grants";
import type { BroadcastHub } from "../../ws/broadcast";
import { prEvidenceSection } from "./pr-evidence";

export class RemotePullRequestError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "invalid_state"
      | "nothing_to_publish"
      | "no_grant"
      | "publish_failed",
    message: string
  ) {
    super(message);
  }
}

export interface RemotePullRequestInput {
  title?: string;
  body?: string;
}

export interface RemotePullRequestResult {
  prUrl: string;
  branch: string;
  /** false when the PR already existed and only new commits were pushed. */
  created: boolean;
}

/** First meaningful line of the conversation's prompt, as a PR/commit title. */
export function remoteSessionTitle(task: Pick<Task, "title" | "description">): string {
  const line =
    task.description
      .split(/\r?\n/)
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find((l) => l.length > 0) ?? task.title;
  return line.length > 72 ? `${line.slice(0, 69).trimEnd()}...` : line;
}

/**
 * Whether the turn that just finished should publish without a second click:
 * a conversational session whose latest run completed and whose user asked for
 * the PR in the conversation (an `explicit_command` grant bound to this branch
 * pair). Returns null for anything else, including agent output without a grant.
 */
export function findRequestedPullRequest(
  db: Db,
  taskId: string,
  runId: string
): { task: Task; grant: PrGrantRow; targetBranch: string } | null {
  const task = db.tasks.getById(taskId);
  if (!task?.tags.includes(REMOTE_SESSION_TAG) || !task.branchName) return null;
  if (db.runs.getById(runId)?.status !== "completed") return null;
  const repo = db.repos.getById(task.repoId);
  if (!repo) return null;
  const targetBranch = task.prTargetBranch || task.baseBranch || repo.defaultBranch;
  let grant = findActiveGrant(db, taskId, {
    repoId: repo.id,
    headBranch: task.branchName,
    targetBranch,
  });
  // The first message of a session can ask for the PR before the turn creates
  // the branch, so it is recorded as pending (`head_branch = ""`). Bind it to
  // the branch that now exists instead of dropping the request; an exact grant
  // supersedes the pending one.
  const pending = findActiveGrant(db, taskId, {
    repoId: repo.id,
    headBranch: "",
    targetBranch,
  });
  if (pending) {
    revokeGrant(db, pending.id, "branch_created");
    if (!grant)
      grant = grantPr(db, {
        taskId,
        accountId: pending.account_id,
        source: pending.source,
        turnId: pending.turn_id,
        repoId: repo.id,
        headBranch: task.branchName,
        targetBranch,
      });
  }
  return grant ? { task, grant, targetBranch } : null;
}

/**
 * "Create PR" for a conversational session, like Claude Code on the web:
 * commit whatever the agent left in the session workspace, push the session
 * branch and open (or update) the pull request. The workspace and the CLI
 * session stay intact, so the conversation can continue and later pushes land
 * on the same PR.
 */
export async function publishRemoteSession(
  taskId: string,
  input: RemotePullRequestInput,
  deps: {
    db: Db;
    git: Pick<
      GitService,
      "commitAll" | "hasCommitsAhead" | "push" | "createPR" | "publishEvidence"
    > & { findPR?: GitService["findPR"] };
    hub: BroadcastHub;
    isRunning: (taskId: string) => boolean;
  }
): Promise<RemotePullRequestResult> {
  const { db, git, hub } = deps;
  const task = db.tasks.getById(taskId);
  if (!task) throw new RemotePullRequestError("not_found", "Session not found");
  if (!task.tags.includes(REMOTE_SESSION_TAG))
    throw new RemotePullRequestError(
      "invalid_state",
      "Only conversational sessions can be published here."
    );
  if (deps.isRunning(taskId) || task.status === "in_progress")
    throw new RemotePullRequestError(
      "invalid_state",
      "Wait for the current turn to finish before creating the pull request."
    );
  const repo = db.repos.getById(task.repoId);
  if (!repo) throw new RemotePullRequestError("not_found", "Repository not found");
  const run = db.runs.listByTask(taskId).find((r) => !!r.worktreePath);
  const branch = task.branchName;
  if (!run?.worktreePath || !branch)
    throw new RemotePullRequestError("invalid_state", "This session has no workspace yet.");
  try {
    await access(join(run.worktreePath, ".git"));
  } catch {
    throw new RemotePullRequestError(
      "invalid_state",
      "The session workspace is no longer available."
    );
  }

  const log = (content: string) => {
    const entry = db.logs.create(run.id, "system", content);
    hub.broadcastToTask(taskId, {
      type: "agent_log",
      runId: run.id,
      taskId,
      stream: "system",
      content,
      timestamp: entry.timestamp,
    });
  };

  // The PR targets the session's explicit target branch, falling back to the worktree base.
  const baseBranch = task.prTargetBranch || task.baseBranch || repo.defaultBranch;

  // Publishing needs an authorization recorded before the push: who asked,
  // where, and for which head/target pair. Agent output cannot create one.
  const grant = findActiveGrant(db, taskId, {
    repoId: repo.id,
    headBranch: branch,
    targetBranch: baseBranch,
  });
  if (!grant) {
    throw new RemotePullRequestError(
      "no_grant",
      "Publishing a pull request needs an explicit request (for example, click Criar PR or ask for it in the conversation)."
    );
  }
  // Later pushes describe the latest turn, not the prompt that opened the PR.
  const latestRequest = task.prUrl
    ? db.runs
        .listByTask(taskId)
        .flatMap((r) => db.logs.listByRun(r.id).filter((l) => l.stream === "stdin"))
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0]?.content
    : undefined;
  const title =
    input.title?.trim() ||
    (latestRequest ? remoteSessionTitle({ title: task.title, description: latestRequest }) : "") ||
    remoteSessionTitle(task);
  try {
    await git.commitAll(run.worktreePath, title);
    if (!(await git.hasCommitsAhead(run.worktreePath, baseBranch)))
      throw new RemotePullRequestError(
        "nothing_to_publish",
        `No changes relative to ${baseBranch}. Ask the agent to make changes first.`
      );
    log(`Pushing ${branch}...`);
    await git.push(run.worktreePath, branch);
    // Reconcile before creating: a retry or a killed turn may have opened the PR
    // already. Match repo + head + base and reuse it instead of duplicating.
    const reconciled = await git
      .findPR?.(run.worktreePath, repo.url, branch, baseBranch)
      .catch(() => null);
    const existingUrl = task.prUrl ?? reconciled ?? null;
    if (existingUrl) {
      if (!task.prUrl) db.tasks.updateField(task.id, "pr_url", existingUrl);
      consumeGrant(db, grant.id);
      const updated = db.tasks.getById(task.id);
      if (updated) hub.broadcastAll({ type: "task_updated", task: updated });
      log(`Pull request updated: ${existingUrl}`);
      return { prUrl: existingUrl, branch, created: false };
    }
    const engine = run.engine || task.engine || "opencode";
    const model = task.model?.split("#")[0];
    const body =
      input.body?.trim() ||
      [
        task.description.trim(),
        "",
        await prEvidenceSection(run.worktreePath, repo.url, branch, git, log),
        "",
        "---",
        `_Opened from a vibe-code remote session (${engine}${model ? ` · ${model}` : ""})._`,
      ].join("\n");
    const prUrl = await git.createPR(run.worktreePath, repo.url, branch, title, body, baseBranch);
    db.tasks.updateField(task.id, "pr_url", prUrl);
    consumeGrant(db, grant.id);
    const updated = db.tasks.getById(task.id);
    if (updated) hub.broadcastAll({ type: "task_updated", task: updated });
    log(`Pull request created: ${prUrl}`);
    return { prUrl, branch, created: true };
  } catch (err) {
    if (err instanceof RemotePullRequestError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    log(`Pull request failed: ${message}`);
    throw new RemotePullRequestError("publish_failed", message);
  }
}
