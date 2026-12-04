import type { Database } from "bun:sqlite";
import type {
  AgentLog,
  AgentRun,
  CreateLabelRequest,
  CreatePromptTemplateRequest,
  CreateRepoRequest,
  CreateTaskRequest,
  EngineEffectiveness,
  Environment,
  GitProvider,
  Label,
  PromptTemplate,
  Repository,
  ReviewFinding,
  RunMetrics,
  RunPhase,
  RunPhaseTiming,
  RunStateSnapshot,
  RunToolItem,
  SkillEffectiveness,
  Task,
  TaskArtifact,
  TaskArtifactKind,
  TaskPriority,
  TaskSchedule,
  TaskStatus,
  UpdateTaskRequest,
} from "@vibe-code/shared";
import { scopedSettings } from "../config/user-settings";
import { redactSecrets } from "../utils/secret-redactor";

interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

function getChanges(info: RunResult): number {
  return info.changes;
}

// Bulk task actions must never reach outside the caller's workspace, even when
// no repo_id is given (the route resolves the workspace; the SQL enforces it).
function taskScopeSql(
  repoId?: string,
  workspaceId?: string | null
): { sql: string; params: string[] } {
  const sql: string[] = [];
  const params: string[] = [];
  if (repoId) {
    sql.push("repo_id = ?");
    params.push(repoId);
  }
  if (workspaceId) {
    sql.push("repo_id IN (SELECT id FROM repositories WHERE workspace_id = ?)");
    params.push(workspaceId);
  }
  return { sql: sql.map((clause) => ` AND ${clause}`).join(""), params };
}

// ─── Priority helpers (int ↔ semantic) ───────────────────────────────────────

const INT_TO_PRIORITY: TaskPriority[] = ["none", "low", "medium", "high", "urgent"];
const PRIORITY_TO_INT: Record<TaskPriority, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

function intToPriority(n: number | null | undefined): TaskPriority {
  return INT_TO_PRIORITY[n ?? 0] ?? "none";
}

function priorityToInt(p: TaskPriority | undefined | null): number {
  return PRIORITY_TO_INT[p ?? "none"] ?? 0;
}

// ─── Row types (snake_case from SQLite) ──────────────────────────────────────

interface RepoRow {
  id: string;
  workspace_id: string | null;
  name: string;
  url: string;
  default_branch: string;
  local_path: string | null;
  status: string;
  provider: string;
  error_message: string | null;
  default_engine?: string | null;
  default_model?: string | null;
  created_at: string;
  updated_at: string;
}

interface TaskRow {
  id: string;
  issue_number: number | null;
  title: string;
  description: string;
  repo_id: string;
  status: string;
  engine: string | null;
  model: string | null;
  priority: number;
  column_order: number;
  base_branch: string | null;
  project_id: string | null;
  start_branch: string | null;
  pr_target_branch: string | null;
  branch_name: string | null;
  pr_url: string | null;
  issue_url: string | null;
  issue_lane: string | null;
  parent_task_id: string | null;
  agent_id: string | null;
  workflow_id: string | null;
  matched_skills: string | null;
  tags: string | null;
  notes: string | null;
  goal: string | null;
  desired_outcome: string | null;
  planner_spec: string | null;
  depends_on: string | null;
  pending_approval: number;
  max_cost: number | null;
  loop_enabled: number;
  loop_max_attempts: number;
  loop_timeout_minutes: number;
  loop_current_attempt: number;
  loop_feedback: string | null;

  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: string;
  task_id: string;
  engine: string;
  status: string;
  current_status: string | null;
  worktree_path: string | null;
  started_at: string | null;
  finished_at: string | null;
  exit_code: number | null;
  error_message: string | null;
  failure_code: string | null;
  session_id: string | null;
  environment_id: string | null;
  litellm_token_id: string | null;
  matched_skills: string | null;
  state_snapshot: string | null;
  cost_stats: string | null;
  token_usage: string | null;
  checkpoint: string | null;
  rewound_at: string | null;
  created_at: string;
}

interface RunPhaseRow {
  id: number;
  run_id: string;
  phase: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
}

interface LogRow {
  id: number;
  run_id: string;
  stream: string;
  content: string;
  timestamp: string;
}

interface EnvironmentRow {
  id: string;
  repo_id: string;
  key_hash: string;
  base_image: string;
  lockfile: string;
  lockfile_hash: string;
  package_manager: string;
  package_manager_version: string | null;
  path: string;
  status: string;
  error_message: string | null;
  size_bytes: number | null;
  created_at: string;
  updated_at: string;
  last_used_at: string;
}

interface ArtifactRow {
  id: string;
  task_id: string;
  run_id: string | null;
  kind: string;
  title: string;
  uri: string;
  metadata: string | null;
  created_at: string;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  sha256: string | null;
  expires_at: string | null;
  account_id: string | null;
}

// ─── Mappers ─────────────────────────────────────────────────────────────────

function mapRepo(row: RepoRow): Repository {
  return {
    id: row.id,
    workspaceId: row.workspace_id ?? undefined,
    name: row.name,
    url: row.url,
    defaultBranch: row.default_branch,
    localPath: row.local_path,
    status: row.status as Repository["status"],
    provider: (row.provider || "github") as GitProvider,
    errorMessage: row.error_message,
    defaultEngine: row.default_engine ?? null,
    defaultModel: row.default_model ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTask(row: TaskRow): Task {
  return {
    id: row.id,
    issueNumber: row.issue_number ?? undefined,
    title: row.title,
    description: row.description,
    repoId: row.repo_id,
    status: row.status as Task["status"],
    engine: row.engine,
    model: row.model,
    priority: intToPriority(row.priority),
    columnOrder: row.column_order,
    baseBranch: row.base_branch,
    projectId: row.project_id ?? null,
    startBranch: row.start_branch ?? row.base_branch,
    prTargetBranch: row.pr_target_branch ?? row.base_branch,
    branchName: row.branch_name,
    prUrl: row.pr_url,
    issueUrl: row.issue_url,
    issueLane: row.issue_lane ?? null,
    parentTaskId: row.parent_task_id,
    agentId: row.agent_id,
    workflowId: row.workflow_id ?? null,
    matchedSkills: JSON.parse(row.matched_skills || "[]") as string[],
    tags: JSON.parse(row.tags || "[]") as string[],
    notes: row.notes ?? "",
    goal: row.goal ?? null,
    desiredOutcome: row.desired_outcome ?? null,
    plannerSpec: row.planner_spec ?? null,
    dependsOn: JSON.parse(row.depends_on || "[]") as string[],
    pendingApproval: Boolean(row.pending_approval),
    maxCost: row.max_cost ?? undefined,
    loopConfig: row.loop_enabled
      ? {
          enabled: Boolean(row.loop_enabled),
          maxAttempts: row.loop_max_attempts,
          timeoutMinutes: row.loop_timeout_minutes,
          feedback: row.loop_feedback ?? undefined,
          currentAttempt: row.loop_current_attempt,
        }
      : undefined,

    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    taskId: row.task_id,
    engine: row.engine,
    status: row.status as AgentRun["status"],
    currentStatus: (row.current_status as AgentRun["currentStatus"]) ?? null,
    worktreePath: row.worktree_path,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    exitCode: row.exit_code,
    errorMessage: row.error_message,
    failureCode: (row.failure_code as AgentRun["failureCode"]) ?? null,
    sessionId: row.session_id,
    environmentId: row.environment_id ?? null,
    litellmTokenId: row.litellm_token_id,
    matchedSkills: row.matched_skills,
    stateSnapshot: row.state_snapshot,
    costStats: row.cost_stats ? JSON.parse(row.cost_stats) : null,
    tokenUsage: row.token_usage ? JSON.parse(row.token_usage) : null,
    checkpoint: row.checkpoint ?? null,
    rewoundAt: row.rewound_at ?? null,
    createdAt: row.created_at,
  };
}

function mapEnvironment(row: EnvironmentRow): Environment {
  return {
    id: row.id,
    repoId: row.repo_id,
    keyHash: row.key_hash,
    baseImage: row.base_image,
    lockfile: row.lockfile,
    lockfileHash: row.lockfile_hash,
    packageManager: row.package_manager,
    packageManagerVersion: row.package_manager_version,
    path: row.path,
    status: row.status as Environment["status"],
    errorMessage: row.error_message,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };
}

function mapRunPhase(row: RunPhaseRow): RunPhaseTiming {
  return {
    id: row.id,
    runId: row.run_id,
    phase: row.phase,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    status: row.status as RunPhaseTiming["status"],
    errorCode: row.error_code,
    errorMessage: row.error_message,
  };
}

function mapLog(row: LogRow): AgentLog {
  return {
    id: row.id,
    runId: row.run_id,
    stream: row.stream as AgentLog["stream"],
    content: row.content,
    timestamp: row.timestamp,
  };
}

function mapArtifact(row: ArtifactRow): TaskArtifact {
  return {
    id: row.id,
    taskId: row.task_id,
    runId: row.run_id,
    kind: row.kind as TaskArtifactKind,
    title: row.title,
    uri: row.uri,
    metadata: row.metadata ? JSON.parse(row.metadata) : null,
    createdAt: row.created_at,
    storagePath: row.storage_path ?? undefined,
    fileName: row.file_name ?? undefined,
    mimeType: row.mime_type ?? undefined,
    sizeBytes: row.size_bytes ?? undefined,
    sha256: row.sha256 ?? undefined,
    expiresAt: row.expires_at ?? undefined,
    accountId: row.account_id ?? undefined,
  };
}

// ─── Repository Queries ──────────────────────────────────────────────────────

// ─── Workspaces ──────────────────────────────────────────────────────────────

export interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  owner_account_id: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  /** Account that owns the workspace; null for the operator/API-key scope. */
  ownerAccountId?: string;
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ownerAccountId: row.owner_account_id ?? undefined,
  };
}

export interface CreateWorkspaceRequest {
  id?: string;
  name: string;
  slug: string;
  description?: string;
  ownerAccountId?: string | null;
}

export function createWorkspaceQueries(db: Database) {
  return {
    list: (): Workspace[] => {
      const rows = db
        .prepare<WorkspaceRow, []>("SELECT * FROM workspaces ORDER BY created_at DESC")
        .all();
      return rows.map(mapWorkspace);
    },
    get: (id: string): Workspace | null => {
      const row = db
        .prepare<WorkspaceRow, [string]>("SELECT * FROM workspaces WHERE id = ?")
        .get(id);
      return row ? mapWorkspace(row) : null;
    },
    getBySlug: (slug: string): Workspace | null => {
      const row = db
        .prepare<WorkspaceRow, [string]>("SELECT * FROM workspaces WHERE slug = ?")
        .get(slug);
      return row ? mapWorkspace(row) : null;
    },
    /** Workspaces owned by an account, oldest first (first one is the default). */
    listByOwner: (accountId: string): Workspace[] => {
      const rows = db
        .prepare<WorkspaceRow, [string]>(
          "SELECT * FROM workspaces WHERE owner_account_id = ? ORDER BY created_at ASC"
        )
        .all(accountId);
      return rows.map(mapWorkspace);
    },
    create: (req: CreateWorkspaceRequest): Workspace => {
      const id = req.id || `ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const row = db
        .prepare<WorkspaceRow, [string, string, string, string | null, string | null]>(
          "INSERT INTO workspaces (id, name, slug, description, owner_account_id) VALUES (?, ?, ?, ?, ?) RETURNING *"
        )
        .get(id, req.name, req.slug, req.description || null, req.ownerAccountId ?? null);
      if (!row) throw new Error("Failed to create workspace");
      return mapWorkspace(row);
    },
    update: (id: string, updates: Partial<CreateWorkspaceRequest>): Workspace | null => {
      const parts: string[] = [];
      const vals: unknown[] = [];
      if (updates.name !== undefined) {
        parts.push("name = ?");
        vals.push(updates.name);
      }
      if (updates.slug !== undefined) {
        parts.push("slug = ?");
        vals.push(updates.slug);
      }
      if (updates.description !== undefined) {
        parts.push("description = ?");
        vals.push(updates.description || null);
      }

      if (parts.length === 0) {
        return createWorkspaceQueries(db).get(id);
      }

      parts.push("updated_at = datetime('now')");
      vals.push(id);

      const sql = `UPDATE workspaces SET ${parts.join(", ")} WHERE id = ? RETURNING *`;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = db.prepare(sql).get(...(vals as any)) as WorkspaceRow | undefined;
      return row ? mapWorkspace(row) : null;
    },
    remove: (id: string): void => {
      db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
    },
  };
}

export interface ProjectRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectRequest {
  id?: string;
  workspaceId: string;
  name: string;
  description?: string;
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Projects group one or more repositories inside a workspace. A repository may
 * belong to several projects (issue #262), so the relation lives in
 * `project_repositories` instead of a column on `repositories`.
 */
export function createProjectQueries(db: Database) {
  return {
    listByWorkspace: (workspaceId: string): Project[] => {
      const rows = db
        .prepare<ProjectRow, [string]>(
          "SELECT * FROM projects WHERE workspace_id = ? ORDER BY created_at ASC"
        )
        .all(workspaceId);
      return rows.map(mapProject);
    },
    get: (id: string): Project | null => {
      const row = db.prepare<ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?").get(id);
      return row ? mapProject(row) : null;
    },
    create: (req: CreateProjectRequest): Project => {
      const id = req.id || `proj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const row = db
        .prepare<ProjectRow, [string, string, string, string | null]>(
          "INSERT INTO projects (id, workspace_id, name, description) VALUES (?, ?, ?, ?) RETURNING *"
        )
        .get(id, req.workspaceId, req.name, req.description ?? null);
      if (!row) throw new Error("Failed to create project");
      return mapProject(row);
    },
    update: (
      id: string,
      updates: { name?: string; description?: string | null }
    ): Project | null => {
      const sets: string[] = [];
      const values: (string | null)[] = [];
      if (updates.name !== undefined) {
        sets.push("name = ?");
        values.push(updates.name);
      }
      if (updates.description !== undefined) {
        sets.push("description = ?");
        values.push(updates.description);
      }
      if (sets.length === 0) {
        const row = db.prepare<ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?").get(id);
        return row ? mapProject(row) : null;
      }
      sets.push("updated_at = datetime('now')");
      values.push(id);
      const row = db
        .prepare<ProjectRow, (string | null)[]>(
          `UPDATE projects SET ${sets.join(", ")} WHERE id = ? RETURNING *`
        )
        .get(...values);
      return row ? mapProject(row) : null;
    },
    remove: (id: string): void => {
      db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    },
    addRepo: (projectId: string, repoId: string): boolean => {
      const row = db
        .prepare<{ project_id: string }, [string, string]>(
          "INSERT OR IGNORE INTO project_repositories (project_id, repo_id) VALUES (?, ?) RETURNING project_id"
        )
        .get(projectId, repoId);
      return Boolean(row);
    },
    removeRepo: (projectId: string, repoId: string): void => {
      db.prepare("DELETE FROM project_repositories WHERE project_id = ? AND repo_id = ?").run(
        projectId,
        repoId
      );
    },
    listRepoIds: (projectId: string): string[] =>
      db
        .prepare<{ repo_id: string }, [string]>(
          "SELECT repo_id FROM project_repositories WHERE project_id = ? ORDER BY created_at"
        )
        .all(projectId)
        .map((row) => row.repo_id),
    listProjectsForRepo: (repoId: string): Project[] =>
      db
        .prepare<ProjectRow, [string]>(
          `SELECT p.* FROM projects p
             JOIN project_repositories pr ON pr.project_id = p.id
            WHERE pr.repo_id = ?
            ORDER BY p.created_at`
        )
        .all(repoId)
        .map(mapProject),
    connects: (projectId: string, repoId: string): boolean =>
      Boolean(
        db
          .prepare<{ project_id: string }, [string, string]>(
            "SELECT project_id FROM project_repositories WHERE project_id = ? AND repo_id = ?"
          )
          .get(projectId, repoId)
      ),
  };
}

export function createRepoQueries(db: Database) {
  const stmts = {
    list: db.prepare<RepoRow, []>("SELECT * FROM repositories ORDER BY created_at DESC"),
    listByWorkspace: db.prepare<RepoRow, [string]>(
      "SELECT * FROM repositories WHERE workspace_id = ? ORDER BY created_at DESC"
    ),
    getById: db.prepare<RepoRow, [string]>("SELECT * FROM repositories WHERE id = ?"),
    getByUrl: db.prepare<RepoRow, [string]>("SELECT * FROM repositories WHERE url = ?"),
    insert: db.prepare<RepoRow, [string, string, string, string, string | null]>(
      "INSERT INTO repositories (name, url, default_branch, provider, workspace_id) VALUES (?, ?, ?, ?, ?) RETURNING *"
    ),
    updateStatus: db.prepare<RepoRow, [string, string | null, string | null, string]>(
      "UPDATE repositories SET status = ?, local_path = ?, error_message = ?, updated_at = datetime('now') WHERE id = ? RETURNING *"
    ),
    remove: db.prepare<null, [string]>("DELETE FROM repositories WHERE id = ?"),
  };

  return {
    list: (workspaceId?: string): Repository[] => {
      if (workspaceId) return stmts.listByWorkspace.all(workspaceId).map(mapRepo);
      return stmts.list.all().map(mapRepo);
    },
    getById: (id: string): Repository | null => {
      const row = stmts.getById.get(id);
      return row ? mapRepo(row) : null;
    },
    listByIds: (ids: string[]): Repository[] => {
      if (ids.length === 0) return [];
      const placeholders = ids.map(() => "?").join(", ");
      const rows = db
        .prepare(`SELECT * FROM repositories WHERE id IN (${placeholders})`)
        .all(...ids) as RepoRow[];
      return rows.map(mapRepo);
    },
    create: (
      req: CreateRepoRequest & { provider?: GitProvider; workspaceId?: string }
    ): Repository => {
      const name = extractRepoName(req.url);
      const provider = req.provider ?? detectProviderFromUrl(req.url);
      const row = stmts.insert.get(
        name,
        req.url,
        req.defaultBranch ?? "main",
        provider,
        req.workspaceId ?? null
      );
      if (!row) throw new Error("Failed to create repository");
      return mapRepo(row);
    },
    updateStatus: (
      id: string,
      status: string,
      localPath?: string | null,
      error?: string | null
    ): Repository | null => {
      const row = stmts.updateStatus.get(status, localPath ?? null, error ?? null, id);
      return row ? mapRepo(row) : null;
    },
    updateDefaults: (
      id: string,
      defaults: { defaultEngine?: string | null; defaultModel?: string | null }
    ): Repository | null => {
      const current = db
        .prepare<RepoRow, [string]>("SELECT * FROM repositories WHERE id = ?")
        .get(id);
      if (!current) return null;
      const engine =
        defaults.defaultEngine === undefined
          ? (current.default_engine ?? null)
          : defaults.defaultEngine;
      const model =
        defaults.defaultModel === undefined
          ? (current.default_model ?? null)
          : defaults.defaultModel;
      const row = db
        .prepare<RepoRow, [string | null, string | null, string]>(
          "UPDATE repositories SET default_engine = ?, default_model = ?, updated_at = datetime('now') WHERE id = ? RETURNING *"
        )
        .get(engine, model, id);
      return row ? mapRepo(row) : null;
    },
    remove: (id: string): void => {
      stmts.remove.run(id);
    },
  };
}

// ─── Task Queries ────────────────────────────────────────────────────────────

export function createTaskQueries(db: Database) {
  // Tasks linked to an issue tell the lane sync when they change, whoever changed them.
  const listeners = new Set<(task: Task) => void>();
  const announce = (row: TaskRow | null): Task | null => {
    if (!row) return null;
    const task = mapTask(row);
    if (task.issueUrl) {
      for (const listener of listeners) {
        try {
          listener(task);
        } catch {
          // A faulty subscriber must never break a write.
        }
      }
    }
    return task;
  };

  const stmts = {
    list: db.prepare<TaskRow, []>("SELECT * FROM tasks ORDER BY column_order ASC, created_at DESC"),
    listByRepo: db.prepare<TaskRow, [string]>(
      "SELECT * FROM tasks WHERE repo_id = ? ORDER BY column_order ASC, created_at DESC"
    ),
    listChildren: db.prepare<TaskRow, [string]>(
      "SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC, rowid ASC"
    ),
    listByStatus: db.prepare<TaskRow, [string]>(
      "SELECT * FROM tasks WHERE status = ? ORDER BY column_order ASC"
    ),
    getById: db.prepare<TaskRow, [string]>("SELECT * FROM tasks WHERE id = ?"),
    insert: db.prepare<TaskRow, [string, string, string, string | null, number]>(
      "INSERT INTO tasks (title, description, repo_id, engine, priority) VALUES (?, ?, ?, ?, ?) RETURNING *"
    ),
    update: db.prepare("UPDATE tasks SET updated_at = datetime('now')"),
    remove: db.prepare<null, [string]>("DELETE FROM tasks WHERE id = ?"),
    maxOrder: db.prepare<{ max_order: number | null }, [string]>(
      "SELECT MAX(column_order) as max_order FROM tasks WHERE status = ?"
    ),
  };

  return {
    list: (repoId?: string, status?: string): Task[] => {
      if (repoId) return stmts.listByRepo.all(repoId).map(mapTask);
      if (status) return stmts.listByStatus.all(status).map(mapTask);
      return stmts.list.all().map(mapTask);
    },
    listChildren: (parentTaskId: string): Task[] =>
      stmts.listChildren.all(parentTaskId).map(mapTask),
    getById: (id: string): Task | null => {
      const row = stmts.getById.get(id);
      return row ? mapTask(row) : null;
    },
    create: (req: CreateTaskRequest & { status?: TaskStatus; parentTaskId?: string }): Task => {
      const status = req.status ?? "backlog";
      const title = req.title?.trim() ? req.title.trim() : "Untitled session";
      const maxOrderRow = stmts.maxOrder.get(status);
      const order = (maxOrderRow?.max_order ?? 0) + 1;
      const tagsJson = JSON.stringify(req.tags ?? []);
      const dependsOnJson = JSON.stringify(req.dependsOn ?? []);
      const priorityInt = priorityToInt(req.priority);

      // Auto-assign per-repo sequential issue number inside a transaction
      const row = db.transaction(() => {
        const nextIssueRow = db
          .prepare("SELECT COALESCE(MAX(issue_number), 0) + 1 AS next FROM tasks WHERE repo_id = ?")
          .get(req.repoId) as { next: number };
        const issueNum = nextIssueRow.next;

        return db
          .prepare(
            "INSERT INTO tasks (title, description, repo_id, engine, model, base_branch, project_id, start_branch, pr_target_branch, priority, column_order, status, parent_task_id, tags, agent_id, workflow_id, depends_on, pending_approval, max_cost, issue_url, goal, desired_outcome, issue_number, loop_enabled, loop_max_attempts, loop_timeout_minutes, loop_feedback) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *"
          )
          .get(
            title,
            req.description ?? "",
            req.repoId,
            req.engine ?? null,
            req.model ?? null,
            req.startBranch ?? req.baseBranch ?? null,
            req.projectId ?? null,
            req.startBranch ?? req.baseBranch ?? null,
            req.prTargetBranch ?? req.baseBranch ?? null,
            priorityInt,
            order,
            status,
            req.parentTaskId ?? null,
            tagsJson,
            req.agentId ?? null,
            req.workflowId ?? null,
            dependsOnJson,
            "0",
            req.maxCost ?? null,
            req.issueUrl ?? null,
            req.goal ?? null,
            req.desiredOutcome ?? null,
            issueNum,
            req.loopConfig?.enabled ? 1 : 0,
            req.loopConfig?.maxAttempts ?? 3,
            req.loopConfig?.timeoutMinutes ?? 60,
            req.loopConfig?.feedback ?? null
          ) as TaskRow | null;
      })();

      if (!row) throw new Error("Failed to create task");
      return announce(row as TaskRow) as Task;
    },
    update: (id: string, req: UpdateTaskRequest): Task | null => {
      const sets: string[] = [];
      const values: (string | number | null)[] = [];
      if (req.title !== undefined) {
        sets.push("title = ?");
        values.push(req.title);
      }
      if (req.description !== undefined) {
        sets.push("description = ?");
        values.push(req.description);
      }
      if (req.status !== undefined) {
        sets.push("status = ?");
        values.push(req.status);
      }
      if (req.columnOrder !== undefined) {
        sets.push("column_order = ?");
        values.push(req.columnOrder);
      }
      if (req.engine !== undefined) {
        sets.push("engine = ?");
        values.push(req.engine ?? null);
      }
      if (req.model !== undefined) {
        sets.push("model = ?");
        values.push(req.model ?? null);
      }
      if (req.tags !== undefined) {
        sets.push("tags = ?");
        values.push(JSON.stringify(req.tags));
      }
      if (req.notes !== undefined) {
        sets.push("notes = ?");
        values.push(req.notes);
      }
      if (req.goal !== undefined) {
        sets.push("goal = ?");
        values.push(req.goal ?? null);
      }
      if (req.desiredOutcome !== undefined) {
        sets.push("desired_outcome = ?");
        values.push(req.desiredOutcome ?? null);
      }
      if (req.dependsOn !== undefined) {
        sets.push("depends_on = ?");
        values.push(JSON.stringify(req.dependsOn));
      }
      if (req.pendingApproval !== undefined) {
        sets.push("pending_approval = ?");
        values.push(req.pendingApproval ? "1" : "0");
      }
      if (req.maxCost !== undefined) {
        sets.push("max_cost = ?");
        values.push(req.maxCost ?? null);
      }
      if (req.priority !== undefined) {
        sets.push("priority = ?");
        values.push(priorityToInt(req.priority));
      }
      if (req.baseBranch !== undefined) {
        sets.push("base_branch = ?");
        values.push(req.baseBranch ?? null);
        sets.push("start_branch = ?");
        values.push(req.baseBranch ?? null);
      }
      if (req.projectId !== undefined) {
        sets.push("project_id = ?");
        values.push(req.projectId ?? null);
      }
      if (req.startBranch !== undefined) {
        sets.push("start_branch = ?");
        values.push(req.startBranch ?? null);
        sets.push("base_branch = ?");
        values.push(req.startBranch ?? null);
      }
      if (req.prTargetBranch !== undefined) {
        sets.push("pr_target_branch = ?");
        values.push(req.prTargetBranch ?? null);
      }

      if (sets.length === 0) {
        const currentRow = stmts.getById.get(id);
        return currentRow ? mapTask(currentRow) : null;
      }
      sets.push("updated_at = datetime('now')");
      values.push(id);
      const sql = `UPDATE tasks SET ${sets.join(", ")} WHERE id = ? RETURNING *`;
      const row = db.prepare(sql).get(...values) as TaskRow | null;
      return announce(row);
    },
    updateField: (
      id: string,
      field: "pr_url" | "branch_name" | "status" | "engine" | "model",
      value: string | number | null
    ): Task | null => {
      const allowed = ["pr_url", "branch_name", "status", "engine", "model"] as const;
      if (!allowed.includes(field as (typeof allowed)[number]))
        throw new Error(`Invalid field: ${field}`);
      const sql = `UPDATE tasks SET ${field} = ?, updated_at = datetime('now') WHERE id = ? RETURNING *`;
      const row = db.prepare(sql).get(value, id) as TaskRow | null;
      return announce(row);
    },
    /** Remember the lane the task and its issue agree on (does not count as an edit). */
    setIssueLane: (id: string, lane: string | null): void => {
      db.prepare("UPDATE tasks SET issue_lane = ? WHERE id = ?").run(lane, id);
    },
    /** Called after every write to a task that is linked to an issue. */
    subscribe: (listener: (task: Task) => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    updatePlannerSpec: (id: string, spec: string): void => {
      db.prepare(
        "UPDATE tasks SET planner_spec = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(spec, id);
    },
    remove: (id: string): void => {
      stmts.remove.run(id);
    },
    archiveDone: (repoId?: string, workspaceId?: string | null): number => {
      const scope = taskScopeSql(repoId, workspaceId);
      const info = db
        .prepare(
          `UPDATE tasks SET status = 'archived', updated_at = datetime('now') WHERE status = 'done'${scope.sql}`
        )
        .run(...scope.params);
      return getChanges(info);
    },
    listFailed: (repoId?: string, workspaceId?: string | null): Task[] => {
      const scope = taskScopeSql(repoId, workspaceId);
      return db
        .prepare<TaskRow, string[]>(`SELECT * FROM tasks WHERE status = 'failed'${scope.sql}`)
        .all(...scope.params)
        .map(mapTask);
    },
    clearFailed: (repoId?: string, workspaceId?: string | null): number => {
      const scope = taskScopeSql(repoId, workspaceId);
      const info = db
        .prepare(`DELETE FROM tasks WHERE status = 'failed'${scope.sql}`)
        .run(...scope.params);
      return getChanges(info);
    },
    retryFailed: (repoId?: string): number => {
      const sql = repoId
        ? "UPDATE tasks SET status = 'backlog', updated_at = datetime('now') WHERE status = 'failed' AND repo_id = ?"
        : "UPDATE tasks SET status = 'backlog', updated_at = datetime('now') WHERE status = 'failed'";
      const info = db.prepare(sql).run(...(repoId ? [repoId] : []));
      return getChanges(info);
    },
    cleanupArchived: (days = 30): number => {
      const sql =
        "DELETE FROM tasks WHERE status = 'archived' AND updated_at < datetime('now', '-' || ? || ' days')";
      const info = db.prepare(sql).run(days);
      return getChanges(info);
    },
    incrementLoopAttempt: (id: string): void => {
      db.prepare(
        "UPDATE tasks SET loop_current_attempt = loop_current_attempt + 1, updated_at = datetime('now') WHERE id = ?"
      ).run(id);
    },
  };
}

// ─── Agent Run Queries ───────────────────────────────────────────────────────

export function createRunQueries(db: Database) {
  const stmts = {
    listByTask: db.prepare<RunRow, [string]>(
      "SELECT * FROM agent_runs WHERE task_id = ? ORDER BY created_at DESC, rowid DESC"
    ),
    getById: db.prepare<RunRow, [string]>("SELECT * FROM agent_runs WHERE id = ?"),
    getLatestByTask: db.prepare<RunRow, [string]>(
      "SELECT * FROM agent_runs WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1"
    ),
    getLatestByRepo: db.prepare<RunRow, [string]>(
      `SELECT r.* FROM agent_runs r JOIN tasks t ON t.id = r.task_id
       WHERE t.repo_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1`
    ),
    insert: db.prepare<RunRow, [string, string]>(
      "INSERT INTO agent_runs (task_id, engine) VALUES (?, ?) RETURNING *"
    ),
  };

  return {
    listByTask: (taskId: string): AgentRun[] => stmts.listByTask.all(taskId).map(mapRun),
    getById: (id: string): AgentRun | null => {
      const row = stmts.getById.get(id);
      return row ? mapRun(row) : null;
    },
    /** Most recent run across all tasks of a repository. */
    getLatestByRepo: (repoId: string): AgentRun | null => {
      const row = stmts.getLatestByRepo.get(repoId);
      return row ? mapRun(row) : null;
    },
    listLatestByTaskIds: (taskIds: string[]): AgentRun[] => {
      if (taskIds.length === 0) return [];
      const placeholders = taskIds.map(() => "?").join(", ");
      const rows = db
        .prepare(
          `SELECT * FROM agent_runs WHERE id IN (
            SELECT id FROM (
              SELECT id, task_id, row_number() OVER (
                PARTITION BY task_id ORDER BY created_at DESC, rowid DESC
              ) AS rank
              FROM agent_runs
              WHERE task_id IN (${placeholders})
            ) ranked WHERE rank = 1
          )`
        )
        .all(...taskIds) as RunRow[];
      return rows.map(mapRun);
    },
    getLatestByTask: (taskId: string): AgentRun | null => {
      const row = stmts.getLatestByTask.get(taskId);
      return row ? mapRun(row) : null;
    },
    create: (taskId: string, engine: string): AgentRun => {
      const row = stmts.insert.get(taskId, engine);
      if (!row) throw new Error("Failed to create run");
      return mapRun(row);
    },
    updateStatus: (
      id: string,
      status: string,
      extra?: Partial<
        Record<
          | "started_at"
          | "finished_at"
          | "exit_code"
          | "error_message"
          | "worktree_path"
          | "current_status"
          | "environment_id"
          | "failure_code",
          string | number | null
        >
      >
    ): AgentRun | null => {
      const allowed = [
        "started_at",
        "finished_at",
        "exit_code",
        "error_message",
        "worktree_path",
        "current_status",
        "environment_id",
        "failure_code",
      ] as const;
      const sets = ["status = ?"];
      const values: (string | number | null)[] = [status];
      if (extra) {
        for (const key of allowed) {
          if (key in extra) {
            sets.push(`${key} = ?`);
            values.push(extra[key] ?? null);
          }
        }
      }
      values.push(id);
      const sql = `UPDATE agent_runs SET ${sets.join(", ")} WHERE id = ? RETURNING *`;
      const row = db.prepare(sql).get(...values) as RunRow | null;
      // A run that ends with calls still open leaves none stuck as running.
      if (row && (status === "completed" || status === "failed" || status === "cancelled")) {
        db.prepare(
          "UPDATE run_tool_items SET status = 'interrupted', completed_at = datetime('now') WHERE run_id = ? AND status = 'running'"
        ).run(id);
      }
      return row ? mapRun(row) : null;
    },
    updateLitellmTokenId: (id: string, tokenId: string | null): void => {
      db.prepare("UPDATE agent_runs SET litellm_token_id = ? WHERE id = ?").run(tokenId, id);
    },
    setCheckpoint: (id: string, checkpoint: string): void => {
      db.prepare("UPDATE agent_runs SET checkpoint = ? WHERE id = ?").run(checkpoint, id);
    },
    /** Hide these turns from the conversation; their worktree changes were undone. */
    markRewound: (ids: string[]): void => {
      const mark = db.prepare(
        "UPDATE agent_runs SET rewound_at = datetime('now') WHERE id = ? AND rewound_at IS NULL"
      );
      db.transaction(() => {
        for (const id of ids) mark.run(id);
      })();
    },
    updateSessionId: (id: string, sessionId: string | null): void => {
      db.prepare("UPDATE agent_runs SET session_id = ? WHERE id = ?").run(sessionId, id);
    },
    setEnvironment: (id: string, environmentId: string | null): void => {
      db.prepare("UPDATE agent_runs SET environment_id = ? WHERE id = ?").run(environmentId, id);
    },
    /** Environments a queued/running run is using right now. */
    activeEnvironmentIds: (): Set<string> => {
      const rows = db
        .prepare(
          "SELECT DISTINCT environment_id FROM agent_runs WHERE environment_id IS NOT NULL AND status IN ('queued', 'running')"
        )
        .all() as Array<{ environment_id: string }>;
      return new Set(rows.map((row) => row.environment_id));
    },
    /** Environments backing an unfinished terminal or remote session worktree. */
    protectedEnvironmentIds: (): Set<string> => {
      const rows = db
        .prepare(
          `SELECT DISTINCT r.environment_id
             FROM agent_runs r
             JOIN tasks t ON t.id = r.task_id
            WHERE r.environment_id IS NOT NULL
              AND (r.current_status = 'terminal' OR EXISTS (
                SELECT 1 FROM json_each(t.tags) WHERE value = 'remote-session'
              ))
              AND t.status NOT IN ('done', 'archived')`
        )
        .all() as Array<{ environment_id: string }>;
      return new Set(rows.map((row) => row.environment_id));
    },
    updateMatchedSkills: (id: string, skills: string[]): void => {
      db.prepare("UPDATE agent_runs SET matched_skills = ? WHERE id = ?").run(
        JSON.stringify(skills),
        id
      );
    },
    updateStateSnapshot: (
      id: string,
      phase: RunPhase,
      details: Omit<RunStateSnapshot, "phase" | "ts"> = {}
    ): void => {
      const previous = stmts.getById.get(id);
      let previousDetails: Record<string, unknown> = {};
      try {
        previousDetails = previous?.state_snapshot ? JSON.parse(previous.state_snapshot) : {};
      } catch {
        previousDetails = {};
      }
      const snapshot = JSON.stringify({
        ...previousDetails,
        ...details,
        phase,
        ts: new Date().toISOString(),
      });
      db.prepare("UPDATE agent_runs SET state_snapshot = ?, current_status = ? WHERE id = ?").run(
        snapshot,
        phase,
        id
      );
    },
    updateCostStats: (id: string, costStats: object): void => {
      db.prepare("UPDATE agent_runs SET cost_stats = ? WHERE id = ?").run(
        JSON.stringify(costStats),
        id
      );
    },
    updateTokenUsage: (id: string, tokenUsage: object): void => {
      db.prepare("UPDATE agent_runs SET token_usage = ? WHERE id = ?").run(
        JSON.stringify(tokenUsage),
        id
      );
    },
  };
}

// ─── Environment Queries ─────────────────────────────────────────────────────

export function createEnvironmentQueries(db: Database) {
  return {
    upsert: (params: {
      repoId: string;
      keyHash: string;
      baseImage: string;
      lockfile: string;
      lockfileHash: string;
      packageManager: string;
      packageManagerVersion: string | null;
      path: string;
      status: Environment["status"];
      errorMessage?: string | null;
    }): Environment => {
      const row = db
        .prepare(
          `INSERT INTO environments (
             repo_id, key_hash, base_image, lockfile, lockfile_hash,
             package_manager, package_manager_version, path, status, error_message
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(repo_id, key_hash) DO UPDATE SET
             base_image = excluded.base_image,
             lockfile = excluded.lockfile,
             lockfile_hash = excluded.lockfile_hash,
             package_manager = excluded.package_manager,
             package_manager_version = excluded.package_manager_version,
             path = excluded.path,
             status = excluded.status,
             error_message = excluded.error_message,
             updated_at = datetime('now'),
             last_used_at = datetime('now')
           RETURNING *`
        )
        .get(
          params.repoId,
          params.keyHash,
          params.baseImage,
          params.lockfile,
          params.lockfileHash,
          params.packageManager,
          params.packageManagerVersion,
          params.path,
          params.status,
          params.errorMessage ?? null
        ) as EnvironmentRow | null;
      if (!row) throw new Error("Failed to upsert environment");
      return mapEnvironment(row);
    },
    getById: (id: string): Environment | null => {
      const row = db
        .prepare("SELECT * FROM environments WHERE id = ?")
        .get(id) as EnvironmentRow | null;
      return row ? mapEnvironment(row) : null;
    },
    getByKey: (repoId: string, keyHash: string): Environment | null => {
      const row = db
        .prepare("SELECT * FROM environments WHERE repo_id = ? AND key_hash = ?")
        .get(repoId, keyHash) as EnvironmentRow | null;
      return row ? mapEnvironment(row) : null;
    },
    listByRepo: (repoId: string): Environment[] => {
      const rows = db
        .prepare("SELECT * FROM environments WHERE repo_id = ? ORDER BY last_used_at DESC")
        .all(repoId) as EnvironmentRow[];
      return rows.map(mapEnvironment);
    },
    listAll: (): Environment[] => {
      const rows = db
        .prepare("SELECT * FROM environments ORDER BY last_used_at DESC")
        .all() as EnvironmentRow[];
      return rows.map(mapEnvironment);
    },
    touch: (id: string): void => {
      db.prepare(
        "UPDATE environments SET last_used_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
      ).run(id);
    },
    setStatus: (
      id: string,
      status: Environment["status"],
      errorMessage: string | null = null
    ): void => {
      db.prepare(
        "UPDATE environments SET status = ?, error_message = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(status, errorMessage, id);
    },
  };
}

// ─── Run Phase Queries ───────────────────────────────────────────────────────

export function createRunPhaseQueries(db: Database) {
  const closeOpen = (
    runId: string,
    status: "completed" | "failed",
    errorCode: string | null,
    errorMessage: string | null
  ) => {
    db.prepare(
      `UPDATE run_phases
          SET finished_at = datetime('now'),
              duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER),
              status = ?,
              error_code = ?,
              error_message = ?
        WHERE run_id = ? AND finished_at IS NULL`
    ).run(status, errorCode, errorMessage, runId);
  };

  return {
    /** Closes the previous phase and opens the next one; repeated phases are a no-op. */
    switch: (runId: string, phase: string): void => {
      const open = db
        .prepare(
          "SELECT phase FROM run_phases WHERE run_id = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1"
        )
        .get(runId) as { phase: string } | null;
      if (open?.phase === phase) return;
      closeOpen(runId, "completed", null, null);
      db.prepare("INSERT INTO run_phases (run_id, phase) VALUES (?, ?)").run(runId, phase);
    },
    finish: (
      runId: string,
      status: "completed" | "failed",
      errorCode: string | null = null,
      errorMessage: string | null = null
    ): void => {
      closeOpen(runId, status, errorCode, errorMessage);
    },
    listByRun: (runId: string): RunPhaseTiming[] => {
      const rows = db
        .prepare("SELECT * FROM run_phases WHERE run_id = ? ORDER BY id")
        .all(runId) as RunPhaseRow[];
      return rows.map(mapRunPhase);
    },
  };
}

// ─── Task Artifact Queries ───────────────────────────────────────────────────

export function createArtifactQueries(db: Database) {
  return {
    listByTask: (taskId: string): TaskArtifact[] => {
      const rows = db
        .prepare<ArtifactRow, [string]>(
          "SELECT * FROM task_artifacts WHERE task_id = ? ORDER BY created_at DESC"
        )
        .all(taskId);
      return rows.map(mapArtifact);
    },
    upsert: (params: {
      taskId: string;
      runId?: string | null;
      kind: TaskArtifactKind;
      title: string;
      uri: string;
      metadata?: Record<string, unknown> | null;
    }): TaskArtifact => {
      const row = db
        .prepare<ArtifactRow, [string, string | null, string, string, string, string | null]>(
          `INSERT INTO task_artifacts (task_id, run_id, kind, title, uri, metadata)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id, kind, uri) DO UPDATE SET
             run_id = excluded.run_id,
             title = excluded.title,
             metadata = excluded.metadata
           RETURNING *`
        )
        .get(
          params.taskId,
          params.runId ?? null,
          params.kind,
          params.title,
          params.uri,
          params.metadata ? JSON.stringify(params.metadata) : null
        );
      if (!row) throw new Error("Failed to upsert task artifact");
      return mapArtifact(row);
    },
    getById: (taskId: string, id: string): TaskArtifact | null => {
      const row = db
        .prepare<ArtifactRow, [string, string]>(
          "SELECT * FROM task_artifacts WHERE task_id = ? AND id = ?"
        )
        .get(taskId, id);
      return row ? mapArtifact(row) : null;
    },
    createFile: (params: {
      id: string;
      taskId: string;
      runId?: string | null;
      kind: TaskArtifactKind;
      title: string;
      fileName: string;
      storagePath: string;
      mimeType: string;
      sizeBytes: number;
      sha256: string;
      expiresAt: string;
      accountId?: string | null;
      metadata?: Record<string, unknown> | null;
    }): TaskArtifact => {
      const row = db
        .prepare<
          ArtifactRow,
          [
            string,
            string,
            string | null,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            string,
            string,
            string | null,
            string | null,
          ]
        >(
          `INSERT INTO task_artifacts
             (id, task_id, run_id, kind, title, uri, storage_path, file_name, mime_type,
              size_bytes, sha256, expires_at, account_id, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING *`
        )
        .get(
          params.id,
          params.taskId,
          params.runId ?? null,
          params.kind,
          params.title,
          `artifact://${params.id}/${params.fileName}`,
          params.storagePath,
          params.fileName,
          params.mimeType,
          params.sizeBytes,
          params.sha256,
          params.expiresAt,
          params.accountId ?? null,
          params.metadata ? JSON.stringify(params.metadata) : null
        );
      if (!row) throw new Error("Failed to create file artifact");
      return mapArtifact(row);
    },
    sumBytesByAccount: (accountId: string | null): number => {
      const row = db
        .prepare<{ total: number | null }, [string | null]>(
          "SELECT SUM(size_bytes) AS total FROM task_artifacts WHERE account_id IS ?"
        )
        .get(accountId);
      return row?.total ?? 0;
    },
    listExpired: (nowIso: string): TaskArtifact[] =>
      db
        .prepare<ArtifactRow, [string]>(
          "SELECT * FROM task_artifacts WHERE expires_at IS NOT NULL AND expires_at <= ?"
        )
        .all(nowIso)
        .map(mapArtifact),
    removeById: (id: string): void => {
      db.prepare("DELETE FROM task_artifacts WHERE id = ?").run(id);
    },
  };
}

// ─── Agent Log Queries ───────────────────────────────────────────────────────

export function createLogQueries(db: Database) {
  const stmts = {
    listByRun: db.prepare<LogRow, [string]>(
      "SELECT * FROM agent_logs WHERE run_id = ? ORDER BY id ASC"
    ),
    listByRunAfter: db.prepare<LogRow, [string, number, number]>(
      "SELECT * FROM agent_logs WHERE run_id = ? AND id > ? ORDER BY id ASC LIMIT ?"
    ),
    listByRunLatest: db.prepare<LogRow, [string, number]>(
      "SELECT * FROM (SELECT * FROM agent_logs WHERE run_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC"
    ),
    listByTaskAfter: db.prepare<LogRow, [string, number, number]>(
      "SELECT * FROM (SELECT l.* FROM agent_logs l JOIN agent_runs r ON r.id = l.run_id WHERE r.task_id = ? AND l.id > ? ORDER BY l.id DESC LIMIT ?) ORDER BY id ASC"
    ),
    insert: db.prepare<LogRow, [string, string, string]>(
      "INSERT INTO agent_logs (run_id, stream, content) VALUES (?, ?, ?) RETURNING *"
    ),
  };

  return {
    listByRun: (runId: string): AgentLog[] => stmts.listByRun.all(runId).map(mapLog),
    listByRunAfter: (runId: string, afterId: number, limit = 300): AgentLog[] =>
      stmts.listByRunAfter.all(runId, afterId, limit).map(mapLog),
    /** Newest `limit` entries for a run, returned oldest-first. */
    listByRunLatest: (runId: string, limit = 300): AgentLog[] =>
      stmts.listByRunLatest.all(runId, limit).map(mapLog),
    listByTaskAfter: (taskId: string, afterId: number, limit = 300): AgentLog[] =>
      stmts.listByTaskAfter.all(taskId, afterId, limit).map(mapLog),
    create: (runId: string, stream: string, content: string): AgentLog => {
      const row = stmts.insert.get(runId, stream, redactSecrets(content));
      if (!row) throw new Error("Failed to create log");
      return mapLog(row);
    },
  };
}

// ─── Run tool items ──────────────────────────────────────────────────────────

interface ToolItemRow {
  id: number;
  run_id: string;
  tool_id: string;
  tool_name: string;
  kind: string;
  status: string;
  input: string;
  output: string | null;
  truncated: number;
  exit_code: number | null;
  started_at: string;
  completed_at: string | null;
}

function parseInput(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function mapToolItem(row: ToolItemRow): RunToolItem {
  return {
    id: row.id,
    runId: row.run_id,
    toolId: row.tool_id,
    toolName: row.tool_name,
    kind: row.kind as RunToolItem["kind"],
    status: row.status as RunToolItem["status"],
    input: parseInput(row.input),
    output: row.output,
    truncated: row.truncated === 1,
    exitCode: row.exit_code,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export interface ToolItemWrite {
  runId: string;
  toolId: string;
  toolName: string;
  kind: RunToolItem["kind"];
  status: RunToolItem["status"];
  input?: Record<string, unknown>;
  output?: string | null;
  truncated?: boolean;
  exitCode?: number | null;
}

const INPUT_STRING_LIMIT = 2_000;
const INPUT_LIMIT = 8_000;

/** Inputs carry whole file bodies; keep the shape, cut the long strings, never store more than the limit. */
function boundedJson(input: Record<string, unknown>): string {
  const clip = (value: unknown): unknown =>
    typeof value === "string" && value.length > INPUT_STRING_LIMIT
      ? `${value.slice(0, INPUT_STRING_LIMIT)}…`
      : value;
  const json = JSON.stringify(
    Object.fromEntries(Object.entries(input).map(([k, v]) => [k, clip(v)]))
  );
  return json.length > INPUT_LIMIT ? JSON.stringify({ truncated: true }) : json;
}

export function createToolItemQueries(db: Database) {
  const stmts = {
    // A result may arrive without a prior tool_use (finished calls only), so one upsert serves both.
    upsert: db.prepare<
      ToolItemRow,
      [
        string,
        string,
        string,
        string,
        string,
        string,
        string | null,
        number,
        number | null,
        string | null,
      ]
    >(
      `INSERT INTO run_tool_items (run_id, tool_id, tool_name, kind, status, input, output, truncated, exit_code, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (run_id, tool_id) DO UPDATE SET
         status = CASE WHEN run_tool_items.status = 'running' THEN excluded.status ELSE run_tool_items.status END,
         tool_name = CASE WHEN excluded.tool_name = '' THEN run_tool_items.tool_name ELSE excluded.tool_name END,
         kind = CASE WHEN excluded.tool_name = '' THEN run_tool_items.kind ELSE excluded.kind END,
         input = CASE WHEN excluded.input = '{}' THEN run_tool_items.input ELSE excluded.input END,
         output = COALESCE(excluded.output, run_tool_items.output),
         truncated = MAX(run_tool_items.truncated, excluded.truncated),
         exit_code = COALESCE(excluded.exit_code, run_tool_items.exit_code),
         completed_at = COALESCE(excluded.completed_at, run_tool_items.completed_at)
       RETURNING *`
    ),
    listByRun: db.prepare<ToolItemRow, [string, number, number]>(
      "SELECT * FROM run_tool_items WHERE run_id = ? AND id > ? ORDER BY id ASC LIMIT ?"
    ),
  };

  return {
    upsert: (item: ToolItemWrite): RunToolItem => {
      const done = item.status !== "running";
      const row = stmts.upsert.get(
        item.runId,
        item.toolId,
        item.toolName,
        item.kind,
        item.status,
        redactSecrets(boundedJson(item.input ?? {})),
        item.output == null ? null : item.output,
        item.truncated ? 1 : 0,
        item.exitCode ?? null,
        done ? new Date().toISOString() : null
      );
      if (!row) throw new Error("Failed to save tool item");
      return mapToolItem(row);
    },
    /** Items after `afterId`, oldest first. */
    listByRun: (runId: string, afterId = 0, limit = 500): RunToolItem[] =>
      stmts.listByRun.all(runId, afterId, limit).map(mapToolItem),
  };
}

// ─── Settings Queries ────────────────────────────────────────────────────────

export function createSettingsQueries(db: Database) {
  const getStmt = db.prepare<{ value: string }, [string]>(
    "SELECT value FROM settings WHERE key = ?"
  );
  const setStmt = db.prepare<null, [string, string]>(
    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)"
  );
  const allStmt = db.query<{ key: string; value: string }, []>("SELECT key, value FROM settings");

  return scopedSettings(db, {
    get: (key: string): string | null => getStmt.get(key)?.value ?? null,
    set: (key: string, value: string): void => {
      setStmt.run(key, value);
    },
    getAll: (): Record<string, string> => {
      const rows = allStmt.all();
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
  });
}

// ─── Prompt Template Queries ─────────────────────────────────────────────────

interface PromptTemplateRow {
  id: string;
  title: string;
  description: string | null;
  content: string;
  category: string | null;
  is_builtin: number;
  created_at: string;
  updated_at: string;
}

function mapTemplate(row: PromptTemplateRow): PromptTemplate {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    content: row.content,
    category: row.category,
    isBuiltin: row.is_builtin === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createPromptTemplateQueries(db: Database) {
  const stmts = {
    list: db.prepare<PromptTemplateRow, []>(
      "SELECT * FROM prompt_templates ORDER BY is_builtin DESC, created_at ASC"
    ),
    getById: db.prepare<PromptTemplateRow, [string]>("SELECT * FROM prompt_templates WHERE id = ?"),
    insert: db.prepare<PromptTemplateRow, [string, string | null, string, string | null]>(
      "INSERT INTO prompt_templates (title, description, content, category) VALUES (?, ?, ?, ?) RETURNING *"
    ),
    remove: db.prepare<null, [string]>(
      "DELETE FROM prompt_templates WHERE id = ? AND is_builtin = 0"
    ),
  };

  return {
    list: (): PromptTemplate[] => stmts.list.all().map(mapTemplate),
    getById: (id: string): PromptTemplate | null => {
      const row = stmts.getById.get(id);
      return row ? mapTemplate(row) : null;
    },
    create: (req: CreatePromptTemplateRequest): PromptTemplate => {
      const row = stmts.insert.get(
        req.title,
        req.description ?? null,
        req.content,
        req.category ?? null
      );
      if (!row) throw new Error("Failed to create prompt template");
      return mapTemplate(row);
    },
    update: (id: string, req: Partial<CreatePromptTemplateRequest>): PromptTemplate | null => {
      const sets: string[] = [];
      const values: (string | null)[] = [];
      if (req.title !== undefined) {
        sets.push("title = ?");
        values.push(req.title);
      }
      if (req.description !== undefined) {
        sets.push("description = ?");
        values.push(req.description ?? null);
      }
      if (req.content !== undefined) {
        sets.push("content = ?");
        values.push(req.content);
      }
      if (req.category !== undefined) {
        sets.push("category = ?");
        values.push(req.category ?? null);
      }
      if (sets.length === 0) {
        const currentRow = stmts.getById.get(id);
        return currentRow ? mapTemplate(currentRow) : null;
      }
      sets.push("updated_at = datetime('now')");
      values.push(id);
      const sql = `UPDATE prompt_templates SET ${sets.join(", ")} WHERE id = ? AND is_builtin = 0 RETURNING *`;
      const row = db.prepare(sql).get(...values) as PromptTemplateRow | null;
      return row ? mapTemplate(row) : null;
    },
    remove: (id: string): boolean => {
      const info = stmts.remove.run(id);
      return getChanges(info) > 0;
    },
  };
}

// ─── Task Schedule Queries ───────────────────────────────────────────────────

interface ScheduleRow {
  id: string;
  task_id: string;
  cron_expression: string;
  enabled: number;
  open_pr: number;
  deadline_at: string | null;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapSchedule(row: ScheduleRow): TaskSchedule {
  return {
    id: row.id,
    taskId: row.task_id,
    cronExpression: row.cron_expression,
    enabled: row.enabled === 1,
    openPr: row.open_pr === 1,
    deadlineAt: row.deadline_at,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createScheduleQueries(db: Database) {
  return {
    getByTaskId: (taskId: string): TaskSchedule | null => {
      const row = db
        .prepare<ScheduleRow, [string]>("SELECT * FROM task_schedules WHERE task_id = ?")
        .get(taskId);
      return row ? mapSchedule(row) : null;
    },
    upsert: (
      taskId: string,
      cronExpression: string,
      deadlineAt: string | null,
      nextRunAt: string | null,
      openPr = false
    ): TaskSchedule => {
      const row = db
        .prepare<ScheduleRow, [string, string, string | null, string | null, number]>(
          `INSERT INTO task_schedules (task_id, cron_expression, deadline_at, next_run_at, open_pr)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(task_id) DO UPDATE SET
             cron_expression = excluded.cron_expression,
             deadline_at = excluded.deadline_at,
             next_run_at = excluded.next_run_at,
             open_pr = excluded.open_pr,
             enabled = 1,
             updated_at = datetime('now')
           RETURNING *`
        )
        .get(taskId, cronExpression, deadlineAt, nextRunAt, openPr ? 1 : 0);
      if (!row) throw new Error("Failed to upsert schedule");
      return mapSchedule(row);
    },
    setEnabled: (taskId: string, enabled: boolean): TaskSchedule | null => {
      const row = db
        .prepare<ScheduleRow, [number, string]>(
          "UPDATE task_schedules SET enabled = ?, updated_at = datetime('now') WHERE task_id = ? RETURNING *"
        )
        .get(enabled ? 1 : 0, taskId);
      return row ? mapSchedule(row) : null;
    },
    remove: (taskId: string): void => {
      db.prepare("DELETE FROM task_schedules WHERE task_id = ?").run(taskId);
    },
    updateAfterRun: (taskId: string, nextRunAt: string | null): void => {
      db.prepare(
        "UPDATE task_schedules SET last_run_at = datetime('now'), next_run_at = ?, updated_at = datetime('now') WHERE task_id = ?"
      ).run(nextRunAt, taskId);
    },
    listAll: (): TaskSchedule[] => {
      const rows = db.prepare<ScheduleRow, []>("SELECT * FROM task_schedules").all();
      return rows.map(mapSchedule);
    },
    listDue: (): TaskSchedule[] => {
      const rows = db
        .prepare<ScheduleRow, []>(
          "SELECT * FROM task_schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= datetime('now') AND (deadline_at IS NULL OR deadline_at > datetime('now'))"
        )
        .all();
      return rows.map(mapSchedule);
    },
    disableExpired: (): void => {
      db.prepare(
        "UPDATE task_schedules SET enabled = 0, updated_at = datetime('now') WHERE deadline_at IS NOT NULL AND deadline_at <= datetime('now') AND enabled = 1"
      ).run();
    },
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export class UnsafeRepoNameError extends Error {}

function extractRepoName(url: string): string {
  // Handle GitHub URLs like https://github.com/user/repo or git@github.com:user/repo.git
  const match = url.match(/([^/\\:]+?)(?:\.git)?$/);
  const name = match?.[1] ?? url;
  // Names become path segments under workspaces/; dot segments and separators must never pass.
  if (name === "." || name === ".." || /[/\\:]/.test(name)) {
    throw new UnsafeRepoNameError(`Cannot derive a safe repository name from URL: ${url}`);
  }
  return name;
}

function detectProviderFromUrl(url: string): GitProvider {
  if (url.includes("github.com")) return "github";
  if (url.includes("gitlab")) return "gitlab";
  return "manual";
}

// ─── Review Findings Queries (M4) ───────────────────────────────────────────

interface FindingRow {
  id: string;
  run_id: string;
  task_id: string;
  repo_id: string;
  persona: string;
  severity: string;
  content: string;
  file_path: string | null;
  resolved: number;
  created_at: string;
}

function mapFinding(row: FindingRow): ReviewFinding {
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id,
    repoId: row.repo_id,
    persona: row.persona,
    severity: row.severity as ReviewFinding["severity"],
    content: row.content,
    filePath: row.file_path,
    resolved: row.resolved === 1,
    createdAt: row.created_at,
  };
}

export function createFindingsQueries(db: Database) {
  return {
    create: (params: {
      runId: string;
      taskId: string;
      repoId: string;
      persona: string;
      severity: string;
      content: string;
      filePath?: string;
    }): ReviewFinding => {
      // Skip duplicate findings (same content for same repo within 30 days)
      const existing = db
        .prepare<{ id: string }, [string, string]>(
          "SELECT id FROM review_findings WHERE repo_id = ? AND content = ? AND resolved = 0 AND created_at >= datetime('now', '-30 days') LIMIT 1"
        )
        .get(params.repoId, params.content);
      if (existing) {
        return mapFinding(
          db
            .prepare<FindingRow, [string]>("SELECT * FROM review_findings WHERE id = ?")
            .get(existing.id) as FindingRow
        );
      }

      const row = db
        .prepare<FindingRow, [string, string, string, string, string, string, string | null]>(
          "INSERT INTO review_findings (run_id, task_id, repo_id, persona, severity, content, file_path) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *"
        )
        .get(
          params.runId,
          params.taskId,
          params.repoId,
          params.persona,
          params.severity,
          params.content,
          params.filePath ?? null
        );
      if (!row) throw new Error("Failed to create finding");
      return mapFinding(row);
    },
    getRecentByRepo: (repoId: string, limit = 20): ReviewFinding[] => {
      const rows = db
        .prepare<FindingRow, [string, number]>(
          `SELECT * FROM review_findings
           WHERE repo_id = ? AND resolved = 0
             AND created_at >= datetime('now', '-30 days')
           GROUP BY content
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(repoId, limit);
      return rows.map(mapFinding);
    },
    listByRepo: (repoId: string, limit = 50): ReviewFinding[] => {
      const rows = db
        .prepare<FindingRow, [string, number]>(
          "SELECT * FROM review_findings WHERE repo_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .all(repoId, limit);
      return rows.map(mapFinding);
    },
    resolve: (id: string): void => {
      db.prepare("UPDATE review_findings SET resolved = 1 WHERE id = ?").run(id);
    },
  };
}

// ─── Run Metrics Queries (M5) ───────────────────────────────────────────────

interface MetricsRow {
  id: string;
  run_id: string;
  task_id: string;
  repo_id: string;
  engine: string;
  model: string | null;
  matched_skills: string | null;
  matched_rules: string | null;
  duration_ms: number | null;
  validator_attempts: number;
  review_blockers: number;
  review_warnings: number;
  final_status: string;
  pr_created: number;
  created_at: string;
}

function mapMetrics(row: MetricsRow): RunMetrics {
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id,
    repoId: row.repo_id,
    engine: row.engine,
    model: row.model,
    matchedSkills: JSON.parse(row.matched_skills || "[]"),
    matchedRules: JSON.parse(row.matched_rules || "[]"),
    durationMs: row.duration_ms,
    validatorAttempts: row.validator_attempts,
    reviewBlockers: row.review_blockers,
    reviewWarnings: row.review_warnings,
    finalStatus: row.final_status,
    prCreated: row.pr_created === 1,
    createdAt: row.created_at,
  };
}

export function createMetricsQueries(db: Database) {
  return {
    create: (params: {
      runId: string;
      taskId: string;
      repoId: string;
      engine: string;
      model?: string;
      matchedSkills: string[];
      matchedRules: string[];
      durationMs?: number;
      validatorAttempts: number;
      reviewBlockers: number;
      reviewWarnings: number;
      finalStatus: string;
      prCreated: boolean;
    }): RunMetrics => {
      const row = db
        .prepare<
          MetricsRow,
          [
            string,
            string,
            string,
            string,
            string | null,
            string,
            string,
            number | null,
            number,
            number,
            number,
            string,
            number,
          ]
        >(
          `INSERT INTO run_metrics (run_id, task_id, repo_id, engine, model, matched_skills, matched_rules, duration_ms, validator_attempts, review_blockers, review_warnings, final_status, pr_created)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
        )
        .get(
          params.runId,
          params.taskId,
          params.repoId,
          params.engine,
          params.model ?? null,
          JSON.stringify(params.matchedSkills),
          JSON.stringify(params.matchedRules),
          params.durationMs ?? null,
          params.validatorAttempts,
          params.reviewBlockers,
          params.reviewWarnings,
          params.finalStatus,
          params.prCreated ? 1 : 0
        );
      if (!row) throw new Error("Failed to create metrics");
      return mapMetrics(row);
    },
    skillEffectiveness: (): SkillEffectiveness[] => {
      // Unnest matched_skills JSON arrays and aggregate per skill
      const rows = db
        .query(
          `WITH skill_runs AS (
            SELECT
              je.value AS skill_name,
              m.final_status,
              m.review_blockers,
              m.review_warnings
            FROM run_metrics m, json_each(m.matched_skills) je
          )
          SELECT
            skill_name AS name,
            COUNT(*) AS total_runs,
            ROUND(100.0 * SUM(CASE WHEN final_status = 'completed' THEN 1 ELSE 0 END) / COUNT(*), 1) AS success_rate,
            ROUND(AVG(review_blockers), 2) AS avg_blockers,
            ROUND(AVG(review_warnings), 2) AS avg_warnings
          FROM skill_runs
          GROUP BY skill_name
          ORDER BY total_runs DESC
          LIMIT 50`
        )
        .all() as {
        name: string;
        total_runs: number;
        success_rate: number;
        avg_blockers: number;
        avg_warnings: number;
      }[];
      return rows.map((r) => ({
        name: r.name,
        totalRuns: r.total_runs,
        successRate: r.success_rate,
        avgBlockers: r.avg_blockers,
        avgWarnings: r.avg_warnings,
      }));
    },
    engineEffectiveness: (): EngineEffectiveness[] => {
      const rows = db
        .query(
          `SELECT
            engine,
            COUNT(*) AS total_runs,
            ROUND(100.0 * SUM(CASE WHEN final_status = 'completed' THEN 1 ELSE 0 END) / COUNT(*), 1) AS success_rate,
            ROUND(AVG(COALESCE(duration_ms, 0)) / 1000.0, 1) AS avg_duration_secs,
            ROUND(AVG(review_blockers), 2) AS avg_blockers,
            ROUND(100.0 * SUM(CASE WHEN pr_created = 1 THEN 1 ELSE 0 END) / COUNT(*), 1) AS pr_rate
          FROM run_metrics
          GROUP BY engine
          ORDER BY total_runs DESC`
        )
        .all() as {
        engine: string;
        total_runs: number;
        success_rate: number;
        avg_duration_secs: number;
        avg_blockers: number;
        pr_rate: number;
      }[];
      return rows.map((r) => ({
        engine: r.engine,
        totalRuns: r.total_runs,
        successRate: r.success_rate,
        avgDurationSecs: r.avg_duration_secs,
        avgBlockers: r.avg_blockers,
        prRate: r.pr_rate,
      }));
    },
  };
}

// ─── Label Queries ────────────────────────────────────────────────────────────

interface LabelRow {
  id: string;
  repo_id: string;
  name: string;
  color: string;
  created_at: string;
}

function mapLabel(row: LabelRow): Label {
  return {
    id: row.id,
    repoId: row.repo_id,
    name: row.name,
    color: row.color,
    createdAt: row.created_at,
  };
}

export function createLabelQueries(db: Database) {
  return {
    listByRepo: (repoId: string): Label[] => {
      return db
        .prepare<LabelRow, [string]>("SELECT * FROM labels WHERE repo_id = ? ORDER BY name ASC")
        .all(repoId)
        .map(mapLabel);
    },
    getById: (id: string): Label | null => {
      const row = db.prepare<LabelRow, [string]>("SELECT * FROM labels WHERE id = ?").get(id);
      return row ? mapLabel(row) : null;
    },
    create: (req: CreateLabelRequest): Label => {
      const row = db
        .prepare<LabelRow, [string, string, string]>(
          "INSERT INTO labels (repo_id, name, color) VALUES (?, ?, ?) RETURNING *"
        )
        .get(req.repoId, req.name, req.color);
      if (!row) throw new Error("Failed to create label");
      return mapLabel(row);
    },
    update: (id: string, name: string, color: string): Label | null => {
      const row = db
        .prepare<LabelRow, [string, string, string]>(
          "UPDATE labels SET name = ?, color = ? WHERE id = ? RETURNING *"
        )
        .get(name, color, id);
      return row ? mapLabel(row) : null;
    },
    remove: (id: string): void => {
      db.prepare("DELETE FROM labels WHERE id = ?").run(id);
    },
    // ── Task↔Label join ──────────────────────────────────────────────────────
    getTaskLabels: (taskId: string): Label[] => {
      return db
        .prepare<LabelRow, [string]>(
          "SELECT l.* FROM labels l JOIN task_labels tl ON tl.label_id = l.id WHERE tl.task_id = ? ORDER BY l.name ASC"
        )
        .all(taskId)
        .map(mapLabel);
    },
    setTaskLabels: (taskId: string, labelIds: string[]): void => {
      db.transaction(() => {
        db.prepare("DELETE FROM task_labels WHERE task_id = ?").run(taskId);
        const ins = db.prepare(
          "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?, ?)"
        );
        for (const labelId of labelIds) {
          ins.run(taskId, labelId);
        }
      })();
    },
    addTaskLabel: (taskId: string, labelId: string): void => {
      db.prepare("INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?, ?)").run(
        taskId,
        labelId
      );
    },
    removeTaskLabel: (taskId: string, labelId: string): void => {
      db.prepare("DELETE FROM task_labels WHERE task_id = ? AND label_id = ?").run(taskId, labelId);
    },
    getByRepoWithCounts: (repoId: string): (Label & { taskCount: number })[] => {
      const rows = db
        .prepare<LabelRow & { task_count: number }, [string]>(
          `SELECT l.*, COUNT(tl.task_id) AS task_count
           FROM labels l
           LEFT JOIN task_labels tl ON tl.label_id = l.id
           WHERE l.repo_id = ?
           GROUP BY l.id
           ORDER BY l.name ASC`
        )
        .all(repoId);
      return rows.map((r) => ({ ...mapLabel(r), taskCount: r.task_count }));
    },
  };
}

// ─── Review Rounds & Issues Queries (M4) ────────────────────────────────────

interface ReviewRoundRow {
  id: string;
  task_id: string;
  round_number: number;
  status: string;
  created_at: string;
  updated_at: string;
}

interface ReviewIssueRow {
  id: string;
  round_id: string;
  task_id: string;
  persona: string;
  severity: string;
  title: string;
  content: string;
  file_path: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ReviewRound {
  id: string;
  taskId: string;
  roundNumber: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewIssue {
  id: string;
  roundId: string;
  taskId: string;
  persona: string;
  severity: string;
  title: string;
  content: string;
  filePath: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

function mapReviewRound(row: ReviewRoundRow): ReviewRound {
  return {
    id: row.id,
    taskId: row.task_id,
    roundNumber: row.round_number,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReviewIssue(row: ReviewIssueRow): ReviewIssue {
  return {
    id: row.id,
    roundId: row.round_id,
    taskId: row.task_id,
    persona: row.persona,
    severity: row.severity,
    title: row.title,
    content: row.content,
    filePath: row.file_path,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateReviewRoundRequest {
  taskId: string;
  roundNumber: number;
}

export interface CreateReviewIssueRequest {
  roundId: string;
  taskId: string;
  persona: string;
  severity: string;
  title: string;
  content: string;
  filePath?: string | null;
}

export interface UpdateReviewIssueRequest {
  status?: string;
  title?: string;
  content?: string;
  severity?: string;
}

export function createReviewRoundQueries(db: Database) {
  return {
    listByTaskId: (taskId: string): ReviewRound[] => {
      const rows = db
        .prepare<ReviewRoundRow, [string]>(
          "SELECT * FROM review_rounds WHERE task_id = ? ORDER BY round_number DESC"
        )
        .all(taskId);
      return rows.map(mapReviewRound);
    },
    getById: (id: string): ReviewRound | null => {
      const row = db
        .prepare<ReviewRoundRow, [string]>("SELECT * FROM review_rounds WHERE id = ?")
        .get(id);
      return row ? mapReviewRound(row) : null;
    },
    getLatestByTaskId: (taskId: string): ReviewRound | null => {
      const row = db
        .prepare<ReviewRoundRow, [string]>(
          "SELECT * FROM review_rounds WHERE task_id = ? ORDER BY round_number DESC LIMIT 1"
        )
        .get(taskId);
      return row ? mapReviewRound(row) : null;
    },
    create: (req: CreateReviewRoundRequest): ReviewRound => {
      const row = db
        .prepare<ReviewRoundRow, [string, number]>(
          "INSERT INTO review_rounds (task_id, round_number) VALUES (?, ?) RETURNING *"
        )
        .get(req.taskId, req.roundNumber);
      if (!row) throw new Error("Failed to create review round");
      return mapReviewRound(row);
    },
    updateStatus: (id: string, status: string): ReviewRound | null => {
      const row = db
        .prepare<ReviewRoundRow, [string, string]>(
          "UPDATE review_rounds SET status = ?, updated_at = datetime('now') WHERE id = ? RETURNING *"
        )
        .get(status, id);
      return row ? mapReviewRound(row) : null;
    },
  };
}

export function createReviewIssueQueries(db: Database) {
  return {
    listByRoundId: (roundId: string): ReviewIssue[] => {
      const rows = db
        .prepare<ReviewIssueRow, [string]>(
          "SELECT * FROM review_issues WHERE round_id = ? ORDER BY created_at DESC"
        )
        .all(roundId);
      return rows.map(mapReviewIssue);
    },
    listByTaskId: (taskId: string, status?: string): ReviewIssue[] => {
      let sql = "SELECT * FROM review_issues WHERE task_id = ?";
      if (status) sql += " AND status = ?";
      sql += " ORDER BY created_at DESC";
      const rows = db
        .prepare<ReviewIssueRow, [string] | [string, string]>(sql)
        .all(...(status ? [taskId, status] : [taskId]));
      return rows.map(mapReviewIssue);
    },
    getById: (id: string): ReviewIssue | null => {
      const row = db
        .prepare<ReviewIssueRow, [string]>("SELECT * FROM review_issues WHERE id = ?")
        .get(id);
      return row ? mapReviewIssue(row) : null;
    },
    create: (req: CreateReviewIssueRequest): ReviewIssue => {
      const row = db
        .prepare<
          ReviewIssueRow,
          [string, string, string, string, string, string, string | null, string]
        >(
          `INSERT INTO review_issues (round_id, task_id, persona, severity, title, content, file_path, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
        )
        .get(
          req.roundId,
          req.taskId,
          req.persona,
          req.severity,
          req.title,
          req.content,
          req.filePath ?? null,
          "open"
        );
      if (!row) throw new Error("Failed to create review issue");
      return mapReviewIssue(row);
    },
    update: (id: string, req: UpdateReviewIssueRequest): ReviewIssue | null => {
      const updates: { col: string; val: unknown }[] = [];
      if (req.status !== undefined) updates.push({ col: "status", val: req.status });
      if (req.title !== undefined) updates.push({ col: "title", val: req.title });
      if (req.content !== undefined) updates.push({ col: "content", val: req.content });
      if (req.severity !== undefined) updates.push({ col: "severity", val: req.severity });

      if (updates.length === 0) {
        const row = db
          .prepare<ReviewIssueRow, [string]>("SELECT * FROM review_issues WHERE id = ?")
          .get(id);
        return row ? mapReviewIssue(row) : null;
      }

      const setClauses = updates.map((u) => `${u.col} = ?`).join(", ");
      const sql = `UPDATE review_issues SET ${setClauses}, updated_at = datetime('now') WHERE id = ? RETURNING *`;
      const stmt = db.prepare(sql);
      const vals = [...updates.map((u) => u.val), id];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = stmt.get(...(vals as any)) as ReviewIssueRow;
      return row ? mapReviewIssue(row) : null;
    },
    remove: (id: string): void => {
      db.prepare("DELETE FROM review_issues WHERE id = ?").run(id);
    },
    removeByRoundId: (roundId: string): void => {
      db.prepare("DELETE FROM review_issues WHERE round_id = ?").run(roundId);
    },
  };
}

// ─── Workflow Memory Queries (M3) ────────────────────────────────────────

interface WorkflowMemoryRow {
  id: string;
  task_id: string;
  scope: "shared" | "task";
  content: string;
  needs_compaction: number;
  compacted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkflowMemory {
  id: string;
  taskId: string;
  scope: "shared" | "task";
  content: string;
  needsCompaction: boolean;
  compactedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapWorkflowMemory(row: WorkflowMemoryRow): WorkflowMemory {
  return {
    id: row.id,
    taskId: row.task_id,
    scope: row.scope,
    content: row.content,
    needsCompaction: row.needs_compaction === 1,
    compactedAt: row.compacted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateWorkflowMemoryRequest {
  taskId: string;
  scope: "shared" | "task";
  content: string;
  needsCompaction?: boolean;
}

export interface UpdateWorkflowMemoryRequest {
  content?: string;
  needsCompaction?: boolean;
  compactedAt?: string | null;
}

export function createMemoryQueries(db: Database) {
  return {
    getByTaskIdAndScope: (taskId: string, scope: "shared" | "task"): WorkflowMemory | null => {
      const row = db
        .prepare<WorkflowMemoryRow, [string, string]>(
          "SELECT * FROM workflow_memories WHERE task_id = ? AND scope = ?"
        )
        .get(taskId, scope);
      return row ? mapWorkflowMemory(row) : null;
    },
    getById: (id: string): WorkflowMemory | null => {
      const row = db
        .prepare<WorkflowMemoryRow, [string]>("SELECT * FROM workflow_memories WHERE id = ?")
        .get(id);
      return row ? mapWorkflowMemory(row) : null;
    },
    listNeedingCompaction: (): WorkflowMemory[] => {
      const rows = db
        .prepare<WorkflowMemoryRow, []>(
          "SELECT * FROM workflow_memories WHERE needs_compaction = 1 ORDER BY updated_at DESC"
        )
        .all();
      return rows.map(mapWorkflowMemory);
    },
    create: (req: CreateWorkflowMemoryRequest): WorkflowMemory => {
      const row = db
        .prepare<WorkflowMemoryRow, [string, string, string, number]>(
          `INSERT INTO workflow_memories (task_id, scope, content, needs_compaction)
           VALUES (?, ?, ?, ?) RETURNING *`
        )
        .get(req.taskId, req.scope, req.content, req.needsCompaction ? 1 : 0);
      if (!row) throw new Error("Failed to create workflow memory");
      return mapWorkflowMemory(row);
    },
    update: (id: string, req: UpdateWorkflowMemoryRequest): WorkflowMemory => {
      const updates: { col: string; val: unknown }[] = [];
      if (req.content !== undefined) updates.push({ col: "content", val: req.content });
      if (req.needsCompaction !== undefined)
        updates.push({ col: "needs_compaction", val: req.needsCompaction ? 1 : 0 });
      if (req.compactedAt !== undefined)
        updates.push({ col: "compacted_at", val: req.compactedAt });

      if (updates.length === 0) {
        const row = db
          .prepare<WorkflowMemoryRow, [string]>("SELECT * FROM workflow_memories WHERE id = ?")
          .get(id);
        if (!row) throw new Error("Workflow memory not found");
        return mapWorkflowMemory(row);
      }

      const setClauses = updates.map((u) => `${u.col} = ?`).join(", ");
      // Build SQL dynamically, execute without strong typing since we have variable columns
      const sql = `UPDATE workflow_memories SET ${setClauses}, updated_at = CURRENT_TIMESTAMP WHERE id = ? RETURNING *`;
      const stmt = db.prepare(sql);
      const vals = [...updates.map((u) => u.val), id];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = stmt.get(...(vals as any)) as WorkflowMemoryRow;
      if (!row) throw new Error("Failed to update workflow memory");
      return mapWorkflowMemory(row);
    },
    removeByTaskId: (taskId: string, scope?: "shared" | "task"): void => {
      if (scope) {
        db.prepare("DELETE FROM workflow_memories WHERE task_id = ? AND scope = ?").run(
          taskId,
          scope
        );
      } else {
        db.prepare("DELETE FROM workflow_memories WHERE task_id = ?").run(taskId);
      }
    },
  };
}
