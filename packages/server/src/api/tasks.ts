import { randomBytes } from "node:crypto";
import { access as accessWorkspace, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentRun,
  type DiffFileSummary,
  type DiffSummary,
  REMOTE_SESSION_TAG,
  statusOfLane,
  type TaskUsageSummary,
  type TaskWithRun,
} from "@vibe-code/shared";
import { Cron } from "croner";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { MemoryService } from "../agents/memory-service";
import type { Orchestrator } from "../agents/orchestrator";
import { MAX_ATTACHMENT_BYTES, saveImageAttachment } from "../agents/orchestrator/attachments";
import {
  appendRuntimeContextHints,
  buildContextAsync,
  buildPrompt,
} from "../agents/orchestrator/prompt";
import { RemotePullRequestError } from "../agents/orchestrator/remote-pr";
import { rewindSession } from "../agents/orchestrator/rewind";
import {
  buildTaskExecutionPlan,
  materializeTaskExecutionPlan,
} from "../agents/orchestrator/task-plan";
import { resolveTurnRange, turnDiffFile, turnDiffSummary } from "../agents/orchestrator/turn-diff";
import {
  ArtifactError,
  type ArtifactStore,
  safeFileName,
  withDownloadUrl,
} from "../artifacts/store";
import { getCurrentUser, isAuthEnabled } from "../auth";
import type { Db } from "../db";
import type { GitService } from "../git/git-service";
import type { LaneSyncService } from "../lanes/lane-sync";
import {
  asForbiddenResponse,
  claimUnmappedRepoForWorkspace,
  enforceRepoAccess,
  enforceTaskAccess,
  resolveAccessContext,
  sanitizeRunForExternal,
  sanitizeTaskForExternal,
} from "../security/access-control";
import { detectExplicitPrRequest, grantPr, revokeTaskGrants } from "../security/pr-grants";
import { deriveSessionTitle } from "../utils/session-name";

function computeNextRun(expression: string): string | null {
  try {
    return new Cron(expression).nextRun()?.toISOString() ?? null;
  } catch {
    return null;
  }
}

const gitRef = z
  .string()
  .refine((v) => !v.trim().startsWith("-"), { message: "Invalid branch name" });

// Mirrors the workflow_memories CHECK(scope IN ('shared','task')) constraint.
const memoryScopeSchema = z.enum(["shared", "task"]);

const createTaskSchema = z.object({
  // Title is optional in the remote-control flow: the harness derives a session
  // name from the prompt when the operator does not provide one.
  title: z.string().optional(),
  description: z.string().optional(),
  repoId: z.string().min(1),
  parentTaskId: z.string().optional(),
  engine: z.string().optional(),
  model: z.string().optional(),
  baseBranch: gitRef.optional(),
  projectId: z.string().optional(),
  startBranch: gitRef.optional(),
  prTargetBranch: gitRef.optional(),
  priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional(),
  tags: z.array(z.string()).optional(),
  agentId: z.string().optional(),
  workflowId: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
  maxCost: z.number().positive().optional(),
  goal: z.string().optional(),
  desiredOutcome: z.string().optional(),
  loopConfig: z
    .object({
      enabled: z.boolean(),
      maxAttempts: z.number().int().min(1).max(20),
      timeoutMinutes: z.number().int().min(5).max(480),
      feedback: z.string().optional(),
    })
    .optional(),
});

const updateTaskSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  status: z
    .enum([
      "scheduled",
      "backlog",
      "in_progress",
      "blocked",
      "review",
      "done",
      "failed",
      "archived",
    ])
    .optional(),
  columnOrder: z.number().optional(),
  engine: z.string().optional(),
  model: z.string().optional(),
  tags: z.array(z.string()).optional(),
  notes: z.string().optional(),
  goal: z.string().nullable().optional(),
  desiredOutcome: z.string().nullable().optional(),
  dependsOn: z.array(z.string()).optional(),
  pendingApproval: z.boolean().optional(),
  maxCost: z.number().positive().nullable().optional(),
  priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional(),
});

const planTaskSchema = z.object({
  materialize: z.boolean().default(true),
  force: z.boolean().default(false),
});

const launchTaskSchema = z.object({
  engine: z.string().optional(),
  model: z.string().optional(),
});

/** Same access gate as the message route; returns the error response, or null when allowed. */
async function taskAccessDenied(c: Context, db: Db, taskId: string): Promise<Response | null> {
  const access = await resolveAccessContext(c, db);
  if (!access.ok || !access.context) {
    const error = access.error;
    if (error) return c.json(asForbiddenResponse(error), error.status);
    return c.json({ error: "unauthorized", message: "Access denied" }, 403);
  }
  const decision = enforceTaskAccess(db, access.context, taskId);
  if (decision) return c.json(asForbiddenResponse(decision), decision.status);
  if (!db.tasks.getById(taskId))
    return c.json({ error: "not_found", message: "Session not found" }, 404);
  return null;
}

function emptyUsageSummary(): TaskUsageSummary {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalCost: 0,
    inputCost: 0,
    outputCost: 0,
    runCount: 0,
    sessionIds: [],
    models: {},
  };
}

function addModelUsage(
  summary: TaskUsageSummary,
  model: string,
  usage: NonNullable<AgentRun["tokenUsage"]>[string]
): void {
  if (!summary.models[model]) {
    summary.models[model] = {
      total_tokens: 0,
      input_tokens: 0,
      output_tokens: 0,
      input_cost: 0,
      output_cost: 0,
      total_cost: 0,
    };
  }
  const modelSummary = summary.models[model];
  const inputCost = usage.input_cost || 0;
  const outputCost = usage.output_cost || 0;
  const totalCost = usage.total_cost || inputCost + outputCost;

  modelSummary.total_tokens += usage.total_tokens || 0;
  modelSummary.input_tokens += usage.input_tokens || 0;
  modelSummary.output_tokens += usage.output_tokens || 0;
  modelSummary.input_cost += inputCost;
  modelSummary.output_cost += outputCost;
  modelSummary.total_cost += totalCost;

  summary.totalTokens += usage.total_tokens || 0;
  summary.inputTokens += usage.input_tokens || 0;
  summary.outputTokens += usage.output_tokens || 0;
  summary.inputCost += inputCost;
  summary.outputCost += outputCost;
  summary.totalCost += totalCost;
}

function buildUsageSummary(runs: AgentRun[]): TaskUsageSummary {
  const summary = emptyUsageSummary();
  const sessionIds = new Set<string>();

  for (const run of runs) {
    summary.runCount += 1;
    if (run.sessionId) sessionIds.add(run.sessionId);
    if (run.tokenUsage && Object.keys(run.tokenUsage).length > 0) {
      for (const [model, usage] of Object.entries(run.tokenUsage))
        addModelUsage(summary, model, usage);
      continue;
    }
    if (run.costStats) {
      addModelUsage(summary, run.engine, {
        total_tokens: run.costStats.total_tokens || 0,
        input_tokens: run.costStats.input_tokens || 0,
        output_tokens: run.costStats.output_tokens || 0,
        input_cost: (run.costStats.input || 0) / 1_000_000,
        output_cost: (run.costStats.output || 0) / 1_000_000,
        total_cost:
          (run.costStats.total ?? (run.costStats.input || 0) + (run.costStats.output || 0)) /
          1_000_000,
      });
    }
  }

  summary.sessionIds = [...sessionIds];
  return summary;
}

const importIssuesSchema = z.object({
  repoId: z.string().min(1),
  issues: z
    .array(
      z.object({
        id: z.string(),
        number: z.number(),
        title: z.string(),
        body: z.string().nullable(),
        labels: z.array(z.string()),
        url: z.string(),
      })
    )
    .min(1)
    .max(200),
  autoLabel: z.string().optional(),
});

export function createTasksRouter(
  db: Db,
  orchestrator: Orchestrator,
  git?: GitService,
  lanes?: LaneSyncService,
  artifactStore?: ArtifactStore
) {
  const router = new Hono();
  const memoryService = new MemoryService(db);

  function mapTasksWithRuns(repoId?: string, status?: string): TaskWithRun[] {
    const tasks = db.tasks.list(repoId, status);
    const latestRunsByTaskId = new Map(
      db.runs.listLatestByTaskIds(tasks.map((task) => task.id)).map((run) => [run.taskId, run])
    );
    const usageByTaskId = new Map(
      tasks.map((task) => [task.id, buildUsageSummary(db.runs.listByTask(task.id))])
    );
    const reposById = new Map(
      db.repos
        .listByIds(Array.from(new Set(tasks.map((task) => task.repoId))))
        .map((repo) => [repo.id, repo])
    );
    return tasks.map((task) => ({
      ...task,
      latestRun: latestRunsByTaskId.get(task.id) ?? undefined,
      usageSummary: usageByTaskId.get(task.id),
      repo: reposById.get(task.repoId) ?? undefined,
    }));
  }

  // Runs act with the repository owner's GitHub token: only the owner may touch a task.
  const guardTask = async (c: Context, next: () => Promise<void>) => {
    const id = c.req.param("id");
    const guarded = isAuthEnabled() && id && db.tasks.getById(id);
    const denied = guarded ? await taskAccessDenied(c, db, id) : null;
    if (denied) return denied;
    await next();
  };
  router.use("/:id", guardTask);
  router.use("/:id/*", guardTask);

  router.get("/", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const accessContext = access.context;

    const repoId = c.req.query("repo_id");
    const status = c.req.query("status");

    if (repoId) {
      const decision = enforceRepoAccess(db, accessContext, repoId);
      if (decision) {
        const repo = db.repos.getById(repoId);
        if (!repo || !claimUnmappedRepoForWorkspace(db, accessContext, repoId)) {
          return c.json(asForbiddenResponse(decision), decision.status);
        }
      }
    }

    const data = mapTasksWithRuns(repoId, status)
      .filter((task) => !enforceRepoAccess(db, accessContext, task.repoId))
      .map((task) => sanitizeTaskForExternal(db, task));

    return c.json({ data });
  });

  router.get("/schedules", (c) => {
    const schedules = db.schedules.listAll();
    const tasks = mapTasksWithRuns();
    const scheduleData = schedules
      .map((schedule) => {
        const task = tasks.find((t) => t.id === schedule.taskId);
        return { schedule, task };
      })
      .filter((s) => !!s.task);
    return c.json({ data: scheduleData });
  });

  router.get("/poll", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const accessContext = access.context;

    const repoId = c.req.query("repo_id");
    const focusedTaskId = c.req.query("focused_task_id") ?? undefined;
    const focusedLogsAfterIdRaw = c.req.query("focused_logs_after_id") ?? "0";
    const focusedLogsAfterId = Number.parseInt(focusedLogsAfterIdRaw, 10);

    if (repoId) {
      const repoDecision = enforceRepoAccess(db, accessContext, repoId);
      if (repoDecision) {
        const repo = db.repos.getById(repoId);
        if (!repo || !claimUnmappedRepoForWorkspace(db, accessContext, repoId)) {
          return c.json(asForbiddenResponse(repoDecision), repoDecision.status);
        }
      }
    }

    const tasks = mapTasksWithRuns(repoId)
      .filter((task) => !enforceRepoAccess(db, accessContext, task.repoId))
      .map((task) => sanitizeTaskForExternal(db, task));
    let focusedTask: TaskWithRun | null = null;
    let focusedLogs: ReturnType<typeof db.logs.listByRun> = [];

    if (focusedTaskId) {
      const taskDecision = enforceTaskAccess(db, accessContext, focusedTaskId);
      if (taskDecision && taskDecision.code !== "not_found") {
        return c.json(asForbiddenResponse(taskDecision), taskDecision.status);
      }

      focusedTask = tasks.find((task) => task.id === focusedTaskId) ?? null;
      if (focusedTask?.latestRun?.id) {
        const remote = focusedTask.tags.includes(REMOTE_SESSION_TAG);
        const afterId = Number.isNaN(focusedLogsAfterId) ? 0 : focusedLogsAfterId;
        if (remote) {
          focusedLogs = db.logs.listByTaskAfter(focusedTask.id, afterId, 400);
        } else if (afterId === 0) {
          // Opening a session loads the latest page, not the first one: long
          // runs would otherwise show stale output and hide the newest turn.
          focusedLogs = db.logs.listByRunLatest(focusedTask.latestRun.id, 400);
        } else {
          focusedLogs = db.logs.listByRunAfter(focusedTask.latestRun.id, afterId, 400);
        }
      }
    }

    return c.json({
      data: {
        tasks,
        focusedTask,
        focusedLogs,
        serverTime: new Date().toISOString(),
      },
    });
  });

  router.post("/archive-done", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const repoId = c.req.query("repo_id");
    if (repoId) {
      const decision = enforceRepoAccess(db, access.context, repoId);
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    }
    const count = db.tasks.archiveDone(repoId, access.context.workspaceId);
    return c.json({ data: { archived: count } });
  });

  router.post("/clear-failed", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const repoId = c.req.query("repo_id");
    if (repoId) {
      const decision = enforceRepoAccess(db, access.context, repoId);
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    }
    const workspaceId = access.context.workspaceId;
    for (const task of db.tasks.listFailed(repoId, workspaceId)) void lanes?.forget(task);
    const count = db.tasks.clearFailed(repoId, workspaceId);
    return c.json({ data: { deleted: count } });
  });

  router.post("/retry-failed", async (c) => {
    const repoId = c.req.query("repo_id");
    const failedTasks = db.tasks.list(repoId, "failed");
    let count = 0;
    for (const task of failedTasks) {
      if (isAuthEnabled() && (await taskAccessDenied(c, db, task.id))) continue;
      try {
        await orchestrator.launch(task);
        count++;
      } catch (_err) {
        /* ignore individual failures */
      }
    }
    return c.json({ data: { retried: count } });
  });

  router.post("/", async (c) => {
    const body = await c.req.json();
    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }

    const repo = db.repos.getById(parsed.data.repoId);
    if (!repo) {
      return c.json({ error: "not_found", message: "Repository not found" }, 404);
    }
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceRepoAccess(db, access.context, repo.id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    if (parsed.data.parentTaskId) {
      const parent = enforceTaskAccess(db, access.context, parsed.data.parentTaskId);
      if (parent) return c.json(asForbiddenResponse(parent), parent.status);
    }

    // Project defaults: a session that does not pick a model uses the project's,
    // as long as it runs on the engine that default was chosen for.
    const engine = parsed.data.engine?.trim() || repo.defaultEngine || undefined;
    const model =
      parsed.data.model ??
      (repo.defaultModel && (!repo.defaultEngine || repo.defaultEngine === engine)
        ? repo.defaultModel
        : undefined);

    // A remote session is continued later by resuming the CLI conversation, so
    // it needs an engine that both honors the resume option and reports a
    // session id; otherwise the context would silently be lost.
    if (parsed.data.tags?.includes(REMOTE_SESSION_TAG)) {
      const engineName = engine;
      if (!engineName || !orchestrator.supportsSessionResume(engineName)) {
        return c.json(
          {
            error: "engine_not_resumable",
            message: `${engineName || "The selected engine"} cannot continue a conversation. Choose an engine that supports resuming sessions.`,
          },
          400
        );
      }
    }

    const title = parsed.data.title?.trim()
      ? parsed.data.title.trim()
      : deriveSessionTitle(parsed.data.description ?? parsed.data.goal ?? "");
    // Project + branches: a session always belongs to a project and records the
    // branch it starts from and the branch the PR targets (issue #262).
    const projectId =
      parsed.data.projectId ?? db.projects?.listProjectsForRepo(repo.id)[0]?.id ?? undefined;
    if (parsed.data.projectId) {
      const project = db.projects.get(parsed.data.projectId);
      if (!project) {
        return c.json({ error: "not_found", message: "Project not found" }, 404);
      }
      if (project.workspaceId !== repo.workspaceId) {
        return c.json(
          {
            error: "project_forbidden",
            message: "Project and repository are in different workspaces",
          },
          403
        );
      }
      if (!db.projects.connects(project.id, repo.id)) {
        return c.json(
          { error: "repo_not_in_project", message: "Repository does not belong to this project" },
          400
        );
      }
    }
    const startBranch =
      parsed.data.startBranch?.trim() || parsed.data.baseBranch?.trim() || repo.defaultBranch;
    const prTargetBranch =
      parsed.data.prTargetBranch?.trim() || parsed.data.baseBranch?.trim() || startBranch;
    const task = db.tasks.create({
      ...parsed.data,
      title,
      engine,
      model,
      projectId,
      startBranch,
      prTargetBranch,
      baseBranch: startBranch,
    });
    return c.json({ data: task }, 201);
  });

  router.post("/:id/plan", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    const body = await c.req.json().catch(() => ({}));
    const parsed = planTaskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }

    const plan = buildTaskExecutionPlan(task);
    const result = parsed.data.materialize
      ? materializeTaskExecutionPlan(db, task, plan, { force: parsed.data.force })
      : { plan, createdTasks: [], reusedTasks: [] };

    return c.json({ data: result });
  });

  router.get("/:id/children", (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    return c.json({ data: db.tasks.listChildren(task.id) });
  });

  // POST /tasks/bulk/from-issues — create multiple tasks from GitHub/GitLab issues
  router.post("/bulk/from-issues", async (c) => {
    const body = await c.req.json();
    const parsed = importIssuesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }

    const repo = db.repos.getById(parsed.data.repoId);
    if (!repo) {
      return c.json({ error: "not_found", message: "Repository not found" }, 404);
    }
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceRepoAccess(db, access.context, repo.id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);

    const created: { id: string; title: string; number: number }[] = [];
    for (const issue of parsed.data.issues) {
      const tags = [...(parsed.data.autoLabel ? [parsed.data.autoLabel] : []), ...issue.labels];
      const description = [issue.body ?? "", "", `---`, `Original issue: ${issue.url}`]
        .filter(Boolean)
        .join("\n");

      // With lane sync on, the issue's own lane label decides the column.
      const lane = lanes?.laneForLabels(repo, issue.labels) ?? null;
      const task = db.tasks.create({
        title: issue.title,
        description,
        repoId: parsed.data.repoId,
        tags: tags.length > 0 ? tags : undefined,
        issueUrl: issue.url,
        ...(lane ? { status: statusOfLane(lane) } : {}),
      });
      if (lane) db.tasks.setIssueLane(task.id, lane);
      created.push({ id: task.id, title: task.title, number: issue.number });
    }

    return c.json({ data: { created, count: created.length } }, 201);
  });

  router.get("/:id", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const taskId = c.req.param("id");
    const taskDecision = enforceTaskAccess(db, access.context, taskId);
    if (taskDecision) return c.json(asForbiddenResponse(taskDecision), taskDecision.status);

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    const latestRun = db.runs.getLatestByTask(task.id);
    const repo = db.repos.getById(task.repoId);
    return c.json({
      data: sanitizeTaskForExternal(db, {
        ...task,
        latestRun: latestRun ?? undefined,
        repo: repo ?? undefined,
      }),
    });
  });

  router.patch("/:id", async (c) => {
    const body = await c.req.json();
    const parsed = updateTaskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }

    const updateRequest = {
      ...parsed.data,
      maxCost: parsed.data.maxCost ?? undefined,
    };
    const task = db.tasks.update(c.req.param("id"), updateRequest);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    return c.json({ data: task });
  });

  router.delete("/:id", (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    db.tasks.remove(c.req.param("id"));
    // Deleting a card takes its issue off the lanes, or the next sync would bring it back.
    void lanes?.forget(task);
    return c.json({ data: { ok: true } });
  });

  router.post("/:id/clone", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    const cloned = db.tasks.create({
      title: `${task.title} (copy)`,
      description: task.description,
      repoId: task.repoId,
      engine: task.engine ?? undefined,
      model: task.model ?? undefined,
      baseBranch: task.baseBranch ?? undefined,
      priority: task.priority,
      tags: task.tags,
    });
    return c.json({ data: cloned }, 201);
  });

  // Supervised sessions: tool calls waiting for the operator.
  /** Undo a turn and everything after it: files back to its checkpoint, turns hidden. */
  router.post("/:id/rewind", async (c) => {
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const task = db.tasks.getById(id);
    if (
      !task?.tags.includes(REMOTE_SESSION_TAG) ||
      !["backlog", "failed", "blocked"].includes(task.status)
    )
      return c.json(
        {
          error: "invalid_state",
          message: "Wait for the current turn to finish or stop it first.",
        },
        409
      );
    const parsed = z
      .object({ runId: z.string().trim().min(1).max(64) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "invalid_input", message: "runId is required." }, 400);
    const outcome = await rewindSession(db, id, parsed.data.runId);
    if (!outcome.ok)
      return c.json({ error: outcome.error, message: outcome.message }, outcome.status);
    const current = db.tasks.getById(id);
    if (current) orchestrator.hub.broadcastAll({ type: "task_updated", task: current });
    return c.json({ data: { rewound: outcome.rewound, message: outcome.message } });
  });

  /** Stores a pasted image in the session workspace and returns its relative path. */
  router.post("/:id/attachments", async (c) => {
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const task = db.tasks.getById(id);
    if (!task?.tags.includes(REMOTE_SESSION_TAG))
      return c.json({ error: "not_found", message: "Session not found" }, 404);
    const parsed = z
      .object({
        data: z
          .string()
          .min(1)
          .max(Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 8),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "invalid_input", message: "Image data is required (max 5 MB)." }, 400);
    const run = db.runs.listByTask(id).find((candidate) => !!candidate.worktreePath);
    if (!run?.worktreePath)
      return c.json(
        { error: "invalid_state", message: "Send the first message before attaching." },
        409
      );
    const saved = await saveImageAttachment(run.worktreePath, parsed.data.data);
    if (!saved.ok)
      return c.json(
        {
          error: saved.error,
          message:
            saved.error === "too_large"
              ? "Image is larger than 5 MB."
              : "Only PNG, JPEG, GIF or WebP images.",
        },
        saved.error === "too_large" ? 413 : 415
      );
    return c.json({ data: { path: saved.path } }, 201);
  });

  router.get("/:id/approvals", async (c) => {
    const denied = await taskAccessDenied(c, db, c.req.param("id"));
    if (denied) return denied;
    return c.json({ data: orchestrator.approvals.listByTask(c.req.param("id")) });
  });

  router.post("/:id/approvals/:approvalId", async (c) => {
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const parsed = z
      .object({ reply: z.enum(["once", "always", "reject"]) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: "invalid_input", message: "reply must be once, always or reject" },
        400
      );
    if (!orchestrator.approvals.resolve(id, c.req.param("approvalId"), parsed.data.reply)) {
      return c.json(
        { error: "not_found", message: "This request was already answered or the turn ended." },
        404
      );
    }
    return c.json({ data: { ok: true } });
  });

  router.get("/:id/questions", async (c) => {
    const denied = await taskAccessDenied(c, db, c.req.param("id"));
    if (denied) return denied;
    return c.json({ data: orchestrator.questions.listByTask(c.req.param("id")) });
  });

  router.post("/:id/questions/:questionId", async (c) => {
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const parsed = z
      .union([
        z.object({ answers: z.array(z.array(z.string()).max(20)).max(10) }),
        z.object({ skip: z.literal(true) }),
      ])
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "invalid_input", message: "send answers or skip" }, 400);
    const questionId = c.req.param("questionId");
    const gone = {
      error: "not_found",
      message: "This question was already answered or the turn ended.",
    };
    if ("skip" in parsed.data) {
      if (!orchestrator.questions.skip(id, questionId)) return c.json(gone, 404);
      return c.json({ data: { ok: true } });
    }
    const outcome = orchestrator.questions.answer(id, questionId, parsed.data.answers);
    if (outcome === "unknown") return c.json(gone, 404);
    if (outcome === "invalid")
      return c.json(
        { error: "invalid_input", message: "The answers do not fit the questions." },
        400
      );
    return c.json({ data: { ok: true } });
  });

  // A remote turn is an explicit user action; it never relies on a closed CLI stdin.
  router.post("/:id/messages", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const id = c.req.param("id");
    const decision = enforceTaskAccess(db, access.context, id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    const task = db.tasks.getById(id);
    if (!task) return c.json({ error: "not_found", message: "Session not found" }, 404);
    if (
      !task.tags.includes(REMOTE_SESSION_TAG) ||
      !["backlog", "failed", "blocked"].includes(task.status)
    ) {
      return c.json(
        {
          error: "invalid_state",
          message: "Wait for the current turn to finish or stop it before sending a message.",
        },
        409
      );
    }
    const parsed = z
      .object({
        message: z.string().trim().min(1).max(100_000),
        // Switch model for this and later turns, like the model picker in Claude Code.
        model: z
          .string()
          .trim()
          .max(200)
          .regex(/^[\w.@:-]+\/[\w./@:+-]+(#[\w-]+)?$/)
          .optional(),
        // Hand the conversation to another engine; it starts a new CLI session with the transcript.
        engine: z
          .string()
          .trim()
          .max(60)
          .regex(/^[a-z0-9-]+$/)
          .optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: "invalid_input", message: "A message of 1–100000 characters is required." },
        400
      );
    const nextEngine = parsed.data.engine ?? task.engine;
    if (!nextEngine || !orchestrator.supportsSessionResume(nextEngine)) {
      return c.json(
        {
          error: "session_unavailable",
          message: `${nextEngine ?? "This session"} cannot continue a conversation. Start a new session with an engine that supports resuming.`,
        },
        409
      );
    }
    const switchingEngine = nextEngine !== task.engine;
    // An explicit order in the person's message authorizes the PR; ambiguous
    // text does not. Agent output never reaches this path. The branch may not
    // exist yet on the first turn, so an empty head branch means "pending".
    if (detectExplicitPrRequest(parsed.data.message)) {
      const repo = db.repos.getById(task.repoId);
      if (repo) {
        grantPr(db, {
          taskId: id,
          accountId: getCurrentUser(db, c)?.accountId ?? null,
          source: "explicit_command",
          turnId: db.runs.listByTask(id)[0]?.id ?? null,
          repoId: repo.id,
          headBranch: task.branchName ?? "",
          targetBranch: task.prTargetBranch || task.baseBranch || repo.defaultBranch,
        });
      }
    }
    let persisted = false;
    try {
      const previous = db.runs.listByTask(id).find((r) => !!r.worktreePath);
      if (previous) {
        // Never silently switch branches or lose the CLI conversation on a follow-up.
        // A handoff starts a fresh CLI session, so it needs no session to resume.
        if (
          (!previous.sessionId && !switchingEngine) ||
          !previous.worktreePath ||
          !task.branchName
        ) {
          return c.json(
            {
              error: "session_unavailable",
              message: "The agent did not report a resumable session. Start a new session.",
            },
            409
          );
        }
        await accessWorkspace(previous.worktreePath);
      }
      let current = task;
      if (switchingEngine || (parsed.data.model && parsed.data.model !== task.model)) {
        // A model belongs to its engine: switching engine without one falls back to its default.
        if (switchingEngine) current = db.tasks.updateField(id, "engine", nextEngine) ?? current;
        const model = parsed.data.model ?? (switchingEngine ? null : current.model);
        current = db.tasks.updateField(id, "model", model ?? null) ?? current;
        persisted = true;
        orchestrator.hub.broadcastAll({ type: "task_updated", task: current });
      }
      const run = await orchestrator.launch(current, undefined, undefined, parsed.data.message);
      const log = db.logs.create(run.id, "stdin", parsed.data.message);
      orchestrator.hub.broadcastToTask(id, {
        type: "agent_log",
        runId: run.id,
        taskId: id,
        stream: "stdin",
        content: log.content,
        timestamp: log.timestamp,
      });
      return c.json({ data: sanitizeRunForExternal(db, run) }, 202);
    } catch (err) {
      // No turn ran: keep the engine and model the user had.
      if (persisted) {
        db.tasks.updateField(id, "engine", task.engine);
        db.tasks.updateField(id, "model", task.model ?? null);
      }
      const capacity = (err as Error & { capacityExceeded?: boolean }).capacityExceeded;
      return c.json(
        {
          error: capacity ? "capacity_full" : "message_failed",
          message: capacity
            ? "All agent slots are in use. Try again when a slot is free."
            : "Unable to continue the session. Check that its workspace is available.",
        },
        capacity ? 429 : 409
      );
    }
  });

  router.post("/:id/launch", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const taskId = c.req.param("id");
    const taskDecision = enforceTaskAccess(db, access.context, taskId);
    if (taskDecision) return c.json(asForbiddenResponse(taskDecision), taskDecision.status);

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    if (task.status !== "backlog" && task.status !== "failed" && task.status !== "blocked") {
      return c.json(
        { error: "invalid_state", message: `Cannot launch task in "${task.status}" status` },
        400
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = launchTaskSchema.safeParse(body);
    const engineOverride = parsed.success ? parsed.data.engine : undefined;
    const modelOverride = parsed.success ? parsed.data.model : undefined;

    try {
      const run = await orchestrator.launch(task, engineOverride, modelOverride);
      return c.json({ data: sanitizeRunForExternal(db, run) }, 202);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCapacity = (err as Error & { capacityExceeded?: boolean }).capacityExceeded;
      return c.json(
        {
          error: isCapacity ? "capacity_full" : "launch_failed",
          message: isCapacity
            ? "Todos os slots de agentes estao em uso. A task fica na fila e pode iniciar quando houver capacidade."
            : msg,
        },
        isCapacity ? 429 : 500
      );
    }
  });

  router.post("/:id/unblock", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    if (task.status !== "blocked") {
      return c.json({ error: "not_blocked", message: "Task is not blocked" }, 400);
    }
    try {
      await orchestrator.unblockTask(task.id);
      return c.json({ data: { ok: true } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "unblock_failed", message: msg }, 500);
    }
  });

  router.post("/:id/cancel", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    // Cancelling drops any pending authorization to publish.
    revokeTaskGrants(db, task.id, "session_cancelled");
    try {
      await orchestrator.cancel(task.id);
      return c.json({ data: { ok: true } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "cancel_failed", message: msg }, 500);
    }
  });

  // Compozy-inspired: Dry Run / Prompt Preview
  router.post("/:id/preview-prompt", async (c) => {
    const taskId = c.req.param("id");
    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    // M3.3: Optionally inject memory if available
    const sharedMemory = db.memories.getByTaskIdAndScope(taskId, "shared");
    const taskMemory = db.memories.getByTaskIdAndScope(taskId, "task");
    const fallbackPrompt = appendRuntimeContextHints(
      buildPrompt(task, sharedMemory?.content, taskMemory?.content),
      { hasPlannerSpec: Boolean(task.plannerSpec) }
    );

    if (!git) {
      return c.json({ data: { prompt: fallbackPrompt, materialized: false } });
    }

    const repo = db.repos.getById(task.repoId);
    if (!repo) {
      return c.json({ data: { prompt: fallbackPrompt, materialized: false } });
    }

    const findingsLoader = (repoId: string) =>
      db.findings.getRecentByRepo(repoId).map((finding) => ({
        persona: finding.persona,
        severity: finding.severity,
        content: finding.content,
      }));

    const parentTaskLoader = async (parentId: string) => {
      const parentTask = db.tasks.getById(parentId);
      if (!parentTask) return null;
      return {
        id: parentTask.id,
        title: parentTask.title,
        description: parentTask.description,
        parentId: parentTask.parentTaskId,
      };
    };

    const barePath = repo.localPath ?? git.getBarePath(repo.name, repo.url);
    const latestRun = db.runs.getLatestByTask(task.id);
    let previewWorktreePath: string | null = null;
    let cleanupWorktreePath: string | null = null;

    try {
      if (latestRun?.worktreePath) {
        try {
          await accessWorkspace(latestRun.worktreePath);
          previewWorktreePath = latestRun.worktreePath;
        } catch {
          previewWorktreePath = null;
        }
      }

      if (!previewWorktreePath) {
        const previewRunId = `preview-${randomBytes(6).toString("hex")}`;
        const baseBranch = task.baseBranch || repo.defaultBranch;
        previewWorktreePath = await git.createWorktree(
          barePath,
          baseBranch,
          repo.name,
          previewRunId,
          baseBranch,
          false
        );
        cleanupWorktreePath = previewWorktreePath;
      }

      const contextResult = await buildContextAsync(
        task,
        previewWorktreePath,
        orchestrator.skillsLoader,
        task.repoId,
        findingsLoader,
        parentTaskLoader,
        (currentTask) => memoryService.getRelevantContext(currentTask),
        () => db.metrics.skillEffectiveness()
      );
      const prompt = appendRuntimeContextHints(contextResult.prompt, {
        hasPlannerSpec: Boolean(task.plannerSpec),
      });

      return c.json({ data: { prompt, materialized: true } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({
        data: {
          prompt: fallbackPrompt,
          materialized: false,
          fallbackReason: message,
        },
      });
    } finally {
      if (cleanupWorktreePath) {
        await git.removeWorktree(barePath, cleanupWorktreePath).catch(() => {});
      }
    }
  });

  // M3.2: Workflow Memory — Two-Tier (shared/task scope)
  router.get("/:id/memory", (c) => {
    const taskId = c.req.param("id");
    const scopeParsed = memoryScopeSchema.safeParse(c.req.query("scope") || "task");
    if (!scopeParsed.success)
      return c.json({ error: "bad_request", message: "scope must be shared or task" }, 400);
    const scope = scopeParsed.data;

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    const memory = db.memories.getByTaskIdAndScope(taskId, scope);
    return c.json({
      data: {
        memory,
        scope,
        needsCompaction: memory
          ? memory.needsCompaction || memory.content.split("\n").length > 150
          : false,
      },
    });
  });

  const memoryUpsertSchema = z.object({
    scope: z.enum(["shared", "task"]),
    content: z.string().min(1).max(100_000),
    compactedAt: z.string().optional(),
  });

  router.put("/:id/memory", async (c) => {
    const taskId = c.req.param("id");
    const parsed = memoryUpsertSchema.safeParse(await c.req.json());

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    if (!parsed.success) {
      return c.json({ error: "bad_request", message: parsed.error.message }, 400);
    }
    const { scope, content, compactedAt } = parsed.data;

    // Upsert: if memory exists, update it; otherwise create
    const existing = db.memories.getByTaskIdAndScope(taskId, scope);
    const memory = existing
      ? db.memories.update(existing.id, { content, compactedAt })
      : db.memories.create({ taskId, scope, content });

    return c.json({
      data: {
        memory,
        needsCompaction: memory.needsCompaction || memory.content.split("\n").length > 150,
      },
    });
  });

  router.post("/:id/approve/request", async (c) => {
    const taskId = c.req.param("id");
    const { message, command } = await c.req.json<{ message: string; command?: string }>();
    const details = JSON.stringify({ message, command, requestedAt: new Date().toISOString() });

    db.tasks.update(taskId, { pendingApproval: true, notes: details });
    const task = db.tasks.getById(taskId);
    if (task) {
      orchestrator.hub.broadcastAll({ type: "task_updated", task });
      orchestrator.hub.broadcastAll({ type: "approval_requested", taskId, message, command });
    }
    return c.json({ ok: true });
  });

  router.get("/:id/approve/status", (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found" }, 404);
    if (task.pendingApproval) return c.json({ status: "pending" });
    if (task.status === "failed" && task.notes?.includes("Rejected"))
      return c.json({ status: "rejected" });
    return c.json({ status: "approved" });
  });

  router.post("/:id/approve/reject", (c) => {
    const taskId = c.req.param("id");
    db.tasks.update(taskId, {
      pendingApproval: false,
      status: "blocked",
      notes: "Rejected by human.",
    });
    const task = db.tasks.getById(taskId);
    if (task) {
      orchestrator.hub.broadcastAll({ type: "task_updated", task });
    }
    return c.json({ ok: true });
  });

  router.post("/:id/approve", async (c) => {
    const taskId = c.req.param("id");
    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    if (!task.pendingApproval) {
      return c.json({ error: "invalid_state", message: "Task does not require approval" }, 400);
    }

    try {
      db.tasks.update(taskId, { pendingApproval: false });
      const updated = db.tasks.getById(taskId);
      if (updated) {
        orchestrator.hub.broadcastAll({ type: "task_updated", task: updated });
      }
      return c.json({ data: { ok: true } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "approve_failed", message: msg }, 500);
    }
  });

  router.post("/:id/retry", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const taskId = c.req.param("id");
    const taskDecision = enforceTaskAccess(db, access.context, taskId);
    if (taskDecision) return c.json(asForbiddenResponse(taskDecision), taskDecision.status);

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    if (task.status !== "failed" && task.status !== "blocked") {
      return c.json(
        { error: "invalid_state", message: "Can only retry failed or blocked tasks" },
        400
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = launchTaskSchema.safeParse(body);
    const engineOverride = parsed.success ? parsed.data.engine : undefined;
    const modelOverride = parsed.success ? parsed.data.model : undefined;

    try {
      const run = await orchestrator.launch(task, engineOverride, modelOverride);
      return c.json({ data: sanitizeRunForExternal(db, run) }, 202);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCapacity = (err as Error & { capacityExceeded?: boolean }).capacityExceeded;
      return c.json(
        {
          error: isCapacity ? "capacity_full" : "retry_failed",
          message: isCapacity
            ? "Todos os slots de agentes estao em uso. A task fica na fila e pode iniciar quando houver capacidade."
            : msg,
        },
        isCapacity ? 429 : 500
      );
    }
  });

  router.post("/:id/retry-pr", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    if (task.status !== "review") {
      return c.json(
        { error: "invalid_state", message: "Can only retry PR for tasks in review" },
        400
      );
    }

    try {
      const prUrl = await orchestrator.retryPR(task.id);
      return c.json({ data: { prUrl } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "retry_pr_failed", message: msg }, 500);
    }
  });

  // "Create PR" for a conversational session: commit, push and open/update the PR.
  router.post("/:id/pull-request", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const id = c.req.param("id");
    const decision = enforceTaskAccess(db, access.context, id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    const parsed = z
      .object({
        title: z.string().trim().max(200).optional(),
        body: z.string().max(50_000).optional(),
      })
      .safeParse((await c.req.json().catch(() => ({}))) ?? {});
    if (!parsed.success)
      return c.json({ error: "invalid_input", message: parsed.error.message }, 400);
    // The API call is the person's explicit request: record the authorization
    // before the push (issue #262), bound to the session branch pair.
    const task = db.tasks.getById(id);
    const repo = task ? db.repos.getById(task.repoId) : null;
    if (task && repo && task.branchName) {
      grantPr(db, {
        taskId: id,
        accountId: getCurrentUser(db, c)?.accountId ?? null,
        source: "api_request",
        turnId: db.runs.listByTask(id)[0]?.id ?? null,
        repoId: repo.id,
        headBranch: task.branchName,
        targetBranch: task.prTargetBranch || task.baseBranch || repo.defaultBranch,
      });
    }
    try {
      const result = await orchestrator.publishRemoteSession(id, parsed.data);
      return c.json({ data: result }, result.created ? 201 : 200);
    } catch (err) {
      if (err instanceof RemotePullRequestError) {
        const status =
          err.code === "not_found"
            ? 404
            : err.code === "publish_failed"
              ? 502
              : err.code === "no_grant"
                ? 403
                : 409;
        return c.json({ error: err.code, message: err.message }, status);
      }
      throw err;
    }
  });

  router.get("/:id/runs", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const taskId = c.req.param("id");
    const taskDecision = enforceTaskAccess(db, access.context, taskId);
    if (taskDecision) return c.json(asForbiddenResponse(taskDecision), taskDecision.status);

    const runs = db.runs.listByTask(taskId).map((run) => sanitizeRunForExternal(db, run));
    return c.json({ data: runs });
  });

  router.get("/:id/artifacts", async (c) => {
    const denied = await taskAccessDenied(c, db, c.req.param("id"));
    if (denied) return denied;
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    return c.json({
      data: db.artifacts.listByTask(task.id).map((artifact) => withDownloadUrl(artifact)),
      ...(artifactStore
        ? { storage: artifactStore.usage(getCurrentUser(db, c)?.accountId ?? null) }
        : {}),
    });
  });

  // Streams/downloads one stored artifact. Inline for the web image types;
  // everything else goes as an attachment.
  router.get("/:id/artifacts/:artifactId/file", async (c) => {
    if (!artifactStore) return c.json({ error: "not_found" }, 404);
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    try {
      const opened = await artifactStore.open(id, c.req.param("artifactId"));
      const fileName = opened.artifact.fileName ?? "artifact";
      const disposition = opened.inline ? "inline" : "attachment";
      const response = new Response(Bun.file(opened.absolutePath), {
        headers: {
          "Content-Type": opened.mimeType,
          "Content-Length": String(opened.size),
          "Content-Disposition": `${disposition}; filename="${fileName.replace(/"/g, "")}"`,
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      });
      return response;
    } catch (err) {
      if (err instanceof ArtifactError) {
        const status =
          err.code === "expired"
            ? 410
            : err.code === "forbidden"
              ? 403
              : err.code === "not_found"
                ? 404
                : 400;
        return c.json({ error: err.code, message: err.message }, status);
      }
      throw err;
    }
  });

  // Registers a file the session produced (path inside its worktree) in the
  // dedicated artifact root, enforcing size, quota and retention.
  router.post("/:id/artifacts", async (c) => {
    if (!artifactStore) return c.json({ error: "artifacts_disabled" }, 503);
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const task = db.tasks.getById(id);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    const parsed = z
      .object({
        path: z.string().trim().min(1).max(2000),
        title: z.string().trim().max(200).optional(),
        kind: z.string().max(40).optional(),
        runId: z.string().max(64).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_input", message: "path is required" }, 400);
    }
    const run = parsed.data.runId
      ? db.runs.getById(parsed.data.runId)
      : db.runs.listByTask(id).find((candidate) => !!candidate.worktreePath);
    if (run && run.taskId !== id)
      return c.json({ error: "not_found", message: "Run not found" }, 404);
    if (!run?.worktreePath) {
      return c.json({ error: "invalid_state", message: "Session has no workspace yet" }, 409);
    }
    try {
      const artifact = await artifactStore.registerFile({
        taskId: id,
        runId: run.id,
        accountId: getCurrentUser(db, c)?.accountId ?? null,
        sourcePath: parsed.data.path,
        allowedRoot: run.worktreePath,
        title: parsed.data.title,
        kind: parsed.data.kind as never,
      });
      return c.json({ data: withDownloadUrl(artifact) }, 201);
    } catch (err) {
      if (err instanceof ArtifactError) {
        const status =
          err.code === "too_large" || err.code === "quota_exceeded" || err.code === "invalid"
            ? 413
            : err.code === "forbidden"
              ? 403
              : 404;
        return c.json({ error: err.code, message: err.message }, status);
      }
      throw err;
    }
  });

  // Raw upload for the browser (small images/logs).
  router.post("/:id/artifacts/upload", async (c) => {
    if (!artifactStore) return c.json({ error: "artifacts_disabled" }, 503);
    const id = c.req.param("id");
    const denied = await taskAccessDenied(c, db, id);
    if (denied) return denied;
    const declared = Number(c.req.header("content-length") ?? "0");
    if (declared > artifactStore.limits.maxBytes) {
      return c.json({ error: "too_large", message: "Artifact exceeds the size limit" }, 413);
    }
    const fileName = safeFileName(c.req.header("x-file-name") ?? "artifact.bin");
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    try {
      const artifact = await artifactStore.registerBytes({
        taskId: id,
        accountId: getCurrentUser(db, c)?.accountId ?? null,
        fileName,
        bytes,
        title: c.req.header("x-artifact-title") ?? undefined,
        mimeType: c.req.header("content-type") ?? undefined,
      });
      return c.json({ data: withDownloadUrl(artifact) }, 201);
    } catch (err) {
      if (err instanceof ArtifactError) {
        return c.json({ error: err.code, message: err.message }, 413);
      }
      throw err;
    }
  });

  // ─── Schedule Endpoints ─────────────────────────────────────────────────────

  const upsertScheduleSchema = z.object({
    cronExpression: z.string().min(1),
    enabled: z.boolean().optional(),
    openPr: z.boolean().optional(),
    deadlineAt: z.string().nullable().optional(),
  });

  router.get("/:id/schedule", (c) => {
    const schedule = db.schedules.getByTaskId(c.req.param("id"));
    return c.json({ data: schedule ?? null });
  });

  router.put("/:id/schedule", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    const body = await c.req.json();
    const parsed = upsertScheduleSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "validation", message: parsed.error.message }, 400);

    // Validate cron expression
    let nextRunAt: string | null;
    try {
      nextRunAt = computeNextRun(parsed.data.cronExpression);
      if (nextRunAt === null) throw new Error("Expression produces no future run");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "validation", message: `Invalid cron expression: ${msg}` }, 400);
    }

    const existingSchedule = db.schedules.getByTaskId(task.id);
    let schedule = db.schedules.upsert(
      task.id,
      parsed.data.cronExpression,
      parsed.data.deadlineAt ?? null,
      nextRunAt,
      parsed.data.openPr ?? existingSchedule?.openPr ?? false
    );

    if (parsed.data.enabled === false) {
      schedule = db.schedules.setEnabled(task.id, false) ?? schedule;
    }

    // Always move the task to "scheduled" template status
    if (task.status !== "scheduled") {
      db.tasks.update(task.id, { status: "scheduled" });
    }

    return c.json({ data: schedule });
  });

  router.delete("/:id/schedule", (c) => {
    db.schedules.remove(c.req.param("id"));
    return c.json({ data: { ok: true } });
  });

  router.post("/:id/schedule/toggle", async (c) => {
    const body = await c.req
      .json<{ enabled?: unknown }>()
      .catch(() => ({}) as { enabled?: unknown });
    const enabled = typeof body?.enabled === "boolean" ? body.enabled : true;
    const schedule = db.schedules.setEnabled(c.req.param("id"), enabled);
    if (!schedule) return c.json({ error: "not_found", message: "No schedule found" }, 404);
    return c.json({ data: schedule });
  });

  router.post("/:id/schedule/run-now", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const taskId = c.req.param("id");
    const taskDecision = enforceTaskAccess(db, access.context, taskId);
    if (taskDecision) return c.json(asForbiddenResponse(taskDecision), taskDecision.status);

    const task = db.tasks.getById(taskId);
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    try {
      const run = await orchestrator.triggerScheduled(task.id);

      // Advance next_run_at on the schedule if one exists
      const schedule = db.schedules.getByTaskId(task.id);
      if (schedule) {
        const next = computeNextRun(schedule.cronExpression);
        db.schedules.updateAfterRun(task.id, next);
      }

      return c.json({ data: sanitizeRunForExternal(db, run) }, 202);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "run_now_failed", message: msg }, 500);
    }
  });

  // ─── Diff Endpoints ─────────────────────────────────────────────────────────

  router.get("/:id/diff", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceTaskAccess(db, access.context, c.req.param("id"));
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    if (!git) return c.json({ error: "unavailable", message: "Git service not configured" }, 500);

    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    if (!task.branchName)
      return c.json({ data: { files: [], totalAdditions: 0, totalDeletions: 0 } as DiffSummary });

    const turn = c.req.query("turn");
    if (turn) {
      const range = resolveTurnRange(db, task.id, turn);
      if (!range.ok)
        return c.json({ error: "turn_unavailable", message: range.message }, range.status);
      try {
        const files = await turnDiffSummary(range);
        return c.json({
          data: {
            files,
            totalAdditions: files.reduce((s, f) => s + f.additions, 0),
            totalDeletions: files.reduce((s, f) => s + f.deletions, 0),
          } satisfies DiffSummary,
        });
      } catch (err) {
        return c.json(
          { error: "diff_failed", message: err instanceof Error ? err.message : String(err) },
          500
        );
      }
    }

    const repo = db.repos.getById(task.repoId);
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);

    const barePath = repo.localPath ?? git.getBarePath(repo.name, repo.url);
    const latestRun = db.runs.getLatestByTask(task.id);

    try {
      // If there's a running agent with a valid git worktree, diff in the worktree
      const preserved = task.tags.includes(REMOTE_SESSION_TAG) || task.tags.includes("manual");
      const useWorktree =
        latestRun?.worktreePath &&
        (latestRun.status === "running" || preserved) &&
        (await accessWorkspace(join(latestRun.worktreePath, ".git")).then(
          () => true,
          () => false
        ));
      const opts = useWorktree
        ? { cwd: latestRun?.worktreePath ?? undefined, workingTree: true }
        : { gitDir: barePath };

      const baseBranch = useWorktree
        ? `origin/${task.baseBranch || repo.defaultBranch}`
        : task.baseBranch || repo.defaultBranch;
      const headBranch = useWorktree ? "HEAD" : task.branchName;

      const files = await git.diffSummary(baseBranch, headBranch, opts);
      const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
      const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);

      return c.json({
        data: {
          files: files as DiffFileSummary[],
          totalAdditions,
          totalDeletions,
        } satisfies DiffSummary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "diff_failed", message: msg }, 500);
    }
  });

  router.get("/:id/diff/file", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceTaskAccess(db, access.context, c.req.param("id"));
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    if (!git) return c.json({ error: "unavailable", message: "Git service not configured" }, 500);

    const filePath = c.req.query("path");
    if (!filePath)
      return c.json({ error: "validation", message: "Missing 'path' query parameter" }, 400);
    // Guard against path traversal (literal ".." and URL-encoded variants)
    // c.req.query already percent-decodes; decoding twice breaks names like "50%off.md".
    const decoded = filePath;
    if (decoded.split("/").includes("..") || decoded.startsWith("/") || decoded.includes("\0"))
      return c.json({ error: "validation", message: "Invalid file path" }, 400);

    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    if (!task.branchName) return c.json({ data: { patch: "" } });

    const turn = c.req.query("turn");
    if (turn) {
      const range = resolveTurnRange(db, task.id, turn);
      if (!range.ok)
        return c.json({ error: "turn_unavailable", message: range.message }, range.status);
      try {
        return c.json({ data: { patch: await turnDiffFile(range, decoded) } });
      } catch (err) {
        return c.json(
          { error: "diff_failed", message: err instanceof Error ? err.message : String(err) },
          500
        );
      }
    }

    const repo = db.repos.getById(task.repoId);
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);

    const barePath = repo.localPath ?? git.getBarePath(repo.name, repo.url);
    const latestRun = db.runs.getLatestByTask(task.id);

    try {
      const preserved = task.tags.includes(REMOTE_SESSION_TAG) || task.tags.includes("manual");
      const useWorktree =
        latestRun?.worktreePath &&
        (latestRun.status === "running" || preserved) &&
        (await accessWorkspace(join(latestRun.worktreePath, ".git")).then(
          () => true,
          () => false
        ));
      const opts = useWorktree
        ? { cwd: latestRun?.worktreePath ?? undefined, workingTree: true }
        : { gitDir: barePath };

      const baseBranch = useWorktree
        ? `origin/${task.baseBranch || repo.defaultBranch}`
        : task.baseBranch || repo.defaultBranch;
      const headBranch = useWorktree ? "HEAD" : task.branchName;

      const patch = await git.diffFileContent(baseBranch, headBranch, filePath, opts);
      return c.json({ data: { patch } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "diff_failed", message: msg }, 500);
    }
  });

  // M7.1: Matched skills for the latest run of a task
  router.get("/:id/matched-skills", (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    const runs = db.runs.listByTask(task.id);
    const latest = runs[0];
    if (!latest) return c.json({ data: [] });
    try {
      const matched = JSON.parse(latest.matchedSkills ?? "[]");
      return c.json({ data: matched });
    } catch {
      return c.json({ data: [] });
    }
  });

  // Download task worktree as a zip archive
  // Open task worktree in editor
  router.post("/:id/open-editor", async (c) => {
    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);

    const repo = db.repos.getById(task.repoId);
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);

    const latestRun = db.runs.getLatestByTask(task.id);
    const targetPath =
      latestRun?.worktreePath ??
      repo.localPath ??
      (git ? git.getBarePath(repo.name, repo.url) : null);

    if (!targetPath) {
      return c.json({ error: "invalid_state", message: "No path available to open" }, 400);
    }

    const onlyPath = c.req.query("onlyPath") === "true";
    if (onlyPath) {
      return c.json({ data: { ok: true, path: targetPath } });
    }

    const editorCommand = process.env.VIBE_CODE_EDITOR || process.env.EDITOR || "code";

    try {
      Bun.spawn([editorCommand, targetPath], {
        detached: true,
        stdio: ["ignore", "ignore", "ignore"],
      }).unref();
      return c.json({ data: { ok: true, path: targetPath } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "editor_failed", message: `Failed to open editor: ${msg}` }, 500);
    }
  });

  router.get("/:id/download", async (c) => {
    if (!git) return c.json({ error: "unavailable", message: "Git service not available" }, 503);

    const task = db.tasks.getById(c.req.param("id"));
    if (!task) return c.json({ error: "not_found", message: "Task not found" }, 404);
    if (!task.branchName) {
      return c.json({ error: "invalid_state", message: "Task has no branch yet" }, 400);
    }

    const repo = db.repos.getById(task.repoId);
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);

    const barePath = repo.localPath ?? git.getBarePath(repo.name, repo.url);
    const safeName = repo.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeBranch = task.branchName.replace(/[^a-zA-Z0-9_/-]/g, "_").replace(/\//g, "-");
    const archiveName = `${safeName}_${safeBranch}.zip`;
    const tmpPath = join(tmpdir(), `vibe-${randomBytes(8).toString("hex")}.zip`);

    try {
      const proc = Bun.spawn(
        ["git", "--git-dir", barePath, "archive", "--format=zip", "-o", tmpPath, task.branchName],
        { stderr: "pipe" }
      );
      const exitCode = await proc.exited;
      if (exitCode !== 0) {
        const errText = await new Response(proc.stderr).text();
        return c.json({ error: "archive_failed", message: errText.trim() }, 500);
      }

      const file = Bun.file(tmpPath);
      const buffer = await file.arrayBuffer();

      c.header("Content-Type", "application/zip");
      c.header("Content-Disposition", `attachment; filename="${archiveName}"`);
      c.header("Content-Length", String(buffer.byteLength));
      return c.body(buffer);
    } finally {
      unlink(tmpPath).catch(() => {});
    }
  });

  return router;
}
