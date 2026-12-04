import type {
  AgentLog,
  AgentRun,
  AgentRunnerStatus,
  AgentTemplate,
  ApprovalReply,
  AuthStatus,
  CreatePromptTemplateRequest,
  CreateRepoRequest,
  CreateTaskRequest,
  CustomProviderInput,
  CustomProviderView,
  DiffSummary,
  EngineDoctorReport,
  EngineEffectiveness,
  EngineInfo,
  ExternalTerminal,
  HarnessModel,
  InboxItem,
  LaneSettings,
  LaunchTaskRequest,
  McpCatalogEntry,
  McpConnection,
  OnboardingImportResult,
  OnboardingState,
  PendingQuestion,
  Project,
  PromptTemplate,
  PrStatus,
  PushConfig,
  PushSendResult,
  QuestionAnswers,
  RegistryAssetRecord,
  RemotePluginCatalog,
  RemoteRepo,
  Repository,
  RepositoryIssue,
  RunToolItem,
  RuntimeOverview,
  SessionBoardResponse,
  SessionSource,
  SettingsResponse,
  SkillEffectiveness,
  SkillPlan,
  SkillsIndex,
  StatsResponse,
  Task,
  TaskArtifact,
  TaskPollResponse,
  TaskSchedule,
  TaskScheduleWithTask,
  TaskWithRun,
  TerminalLiveSession,
  TerminalStartRequest,
  TerminalState,
  TestConnectionResult,
  ToolApproval,
  UpdateLaneSettingsRequest,
  UpdateRepoDefaultsRequest,
  UpdateSettingsRequest,
  UpdateTaskRequest,
  UpsertScheduleRequest,
  VsCodeStatus,
  Workspace,
} from "@vibe-code/shared";

import { getServerUrl, isNativeApp } from "../native/server-url";

const BASE = "/api";

/** Absolute API prefix: the configured server in the Android shell, relative on the web. */
const apiBase = () => (isNativeApp() ? `${getServerUrl() ?? ""}${BASE}` : BASE);

const REQUEST_TIMEOUT_MS = 30_000;
const PR_PUBLISH_TIMEOUT_MS = 300_000;

/** Storage key for the optional access key used by key-protected deployments. */
const API_KEY_STORAGE = "harness-remote-api-key";

/** Read the access key the operator entered on the login screen, if any. */
export function getApiKey(): string | null {
  try {
    return localStorage.getItem(API_KEY_STORAGE);
  } catch {
    return null;
  }
}

/** Persist (or clear) the access key. Requires a reload to affect the socket. */
export function setApiKey(key: string | null): void {
  try {
    if (key) localStorage.setItem(API_KEY_STORAGE, key);
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Shared hooks (`@vibe-code/core`) call `fetch("/api/...")` directly, without
 * this client. On a key-protected server those calls were answered 401, so the
 * access key is added to every relative API request that carries no credentials.
 */
export function installApiKeyFetch(): void {
  const original = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const apiKey = getApiKey();
    if (!apiKey || typeof input !== "string" || !input.startsWith("/api")) {
      return original(input, init);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${apiKey}`);
    return original(input, { ...init, headers });
  }) as typeof fetch;
}

// NOTE: Workspace ID header disabled - API is now public (no authentication)
// function getWorkspaceId(): string | null { ... }

export class ApiError extends Error {
  status: number;
  path: string;
  method: string;

  constructor(message: string, status: number, path: string, method: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.path = path;
    this.method = method;
  }
}

async function request<T>(
  path: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const method = options?.method ?? "GET";

  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  try {
    const workspaceId = localStorage.getItem("vibe_workspace_id");
    if (workspaceId) {
      headers.set("x-workspace-id", workspaceId);
    }
  } catch {
    /* storage unavailable: send the request without the workspace header */
  }

  // API-key auth for key-protected (public) deployments.
  const apiKey = getApiKey();
  if (apiKey) {
    headers.set("Authorization", `Bearer ${apiKey}`);
  }

  try {
    const res = await fetch(`${apiBase()}${path}`, {
      ...options,
      credentials: "same-origin",
      signal: options?.signal ?? controller.signal,
      headers,
    });

    const text = await res.text();
    let json: any = null;

    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        if (!res.ok) {
          throw new ApiError(`Erro ${res.status} em ${method} ${path}`, res.status, path, method);
        }
        throw new ApiError(`Resposta inválida em ${method} ${path}`, res.status, path, method);
      }
    }

    if (!res.ok) {
      const message = json?.message ?? json?.error ?? `Erro ${res.status} em ${method} ${path}`;
      throw new ApiError(message, res.status, path, method);
    }

    return (json?.data ?? null) as T;
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw new ApiError(
        `Timeout de ${Math.round(timeoutMs / 1000)}s em ${method} ${path}`,
        408,
        path,
        method
      );
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      (err as Error)?.message || `Falha de rede em ${method} ${path}`,
      0,
      path,
      method
    );
  } finally {
    clearTimeout(timer);
  }
}

// ─── Repositories ────────────────────────────────────────────────────────────

const pageQuery = ({ offset = 0, limit = 50 }: { offset?: number; limit?: number }) =>
  `offset=${offset}&limit=${limit}`;

export const api = {
  auth: {
    me: () => request<AuthStatus>("/auth/me"),
    logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
    loginUrl: () => "/api/auth/github/start",
    googleLoginUrl: () => "/api/auth/google/start",
  },

  integrations: {
    mcp: () => request<McpConnection[]>("/integrations/mcp"),
    setEnabled: (id: McpConnection["id"], enabled: boolean) =>
      request<McpConnection[]>(`/integrations/mcp/${id}/enabled`, {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      }),
    connect: (id: McpConnection["id"]) =>
      request<{ url: string }>(`/integrations/${id}/connect`, { method: "POST" }),
    saveGitLabToken: (token: string, baseUrl: string) =>
      request<McpConnection[]>("/integrations/gitlab/token", {
        method: "PUT",
        body: JSON.stringify({ token, baseUrl }),
      }),
    saveGitLabApp: (data: { clientId: string; clientSecret?: string; baseUrl: string }) =>
      request<McpConnection[]>("/integrations/gitlab/oauth-app", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    disconnect: (id: McpConnection["id"]) =>
      request<McpConnection[]>(`/integrations/${id}`, { method: "DELETE" }),
    onboarding: {
      get: () => request<OnboardingState>("/integrations/onboarding"),
      saveSecretManager: (project: string, prefix: string) =>
        request<OnboardingState>("/integrations/onboarding/secret-manager", {
          method: "PUT",
          body: JSON.stringify({ project, prefix }),
        }),
      testSecretManager: () =>
        request<{ count: number }>("/integrations/onboarding/secret-manager/test", {
          method: "POST",
        }),
      importAll: () =>
        request<OnboardingImportResult>("/integrations/onboarding/import", { method: "POST" }),
      saveCredential: (id: string, value: string, saveToSecretManager: boolean) =>
        request<OnboardingState>(`/integrations/onboarding/credentials/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({ value, saveToSecretManager }),
        }),
    },
    catalog: () => request<McpCatalogEntry[]>("/integrations/mcp/catalog"),
    install: (id: string, values: Record<string, string>) =>
      request<McpCatalogEntry[]>(`/integrations/mcp/catalog/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify({ values }),
      }),
    uninstall: (id: string) =>
      request<McpCatalogEntry[]>(`/integrations/mcp/catalog/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },

  customProviders: {
    list: () => request<CustomProviderView[]>("/providers/custom"),
    save: (id: string, data: CustomProviderInput) =>
      request<CustomProviderView>(`/providers/custom/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    remove: (id: string) =>
      request<{ ok: boolean }>(`/providers/custom/${encodeURIComponent(id)}`, { method: "DELETE" }),
    test: (id: string) =>
      request<{ ok: boolean; models: string[]; error?: string }>(
        `/providers/custom/${encodeURIComponent(id)}/test`,
        { method: "POST" }
      ),
  },

  vscode: {
    status: () => request<VsCodeStatus>("/vscode/status"),
    open: (taskId: string) =>
      request<{ url: string }>(`/vscode/tasks/${encodeURIComponent(taskId)}`, { method: "POST" }),
  },

  repos: {
    list: () => request<Repository[]>("/repos"),
    get: (id: string) => request<Repository>(`/repos/${id}`),
    /** Default engine/model for new sessions in this project (null clears it). */
    updateDefaults: (id: string, data: UpdateRepoDefaultsRequest) =>
      request<Repository>(`/repos/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    create: (data: CreateRepoRequest) =>
      request<Repository>("/repos", { method: "POST", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ ok: boolean }>(`/repos/${id}`, { method: "DELETE" }),
    deleteLocalClone: (id: string) =>
      request<Repository>(`/repos/${id}/local-clone`, { method: "DELETE" }),
    purgeLocalClones: () =>
      request<{ deleted: number; skipped: number }>(`/repos/local-clones/purge`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }),
    refresh: (id: string) => request<{ ok: boolean }>(`/repos/${id}/refresh`, { method: "POST" }),
    listGitHub: (page: { offset?: number; limit?: number } = {}) =>
      request<RemoteRepo[]>(`/repos/github/list?${pageQuery(page)}`),
    searchGitHub: (q: string, page: { offset?: number; limit?: number } = {}) =>
      request<RemoteRepo[]>(`/repos/github/search?q=${encodeURIComponent(q)}&${pageQuery(page)}`),
    createGitHub: (data: { name: string; description: string; isPrivate: boolean }) =>
      request<RemoteRepo>("/repos/github/create", { method: "POST", body: JSON.stringify(data) }),
    listGitLab: () => request<RemoteRepo[]>("/repos/gitlab/list"),
    searchGitLab: (q: string) =>
      request<RemoteRepo[]>(`/repos/gitlab/search?q=${encodeURIComponent(q)}`),
    createGitLab: (data: { name: string; description: string; isPrivate: boolean }) =>
      request<RemoteRepo>("/repos/gitlab/create", { method: "POST", body: JSON.stringify(data) }),
    branches: (id: string) => request<string[]>(`/repos/${id}/branches`),
    skills: (id: string) => request<SkillsIndex>(`/repos/${id}/skills`),
    manifests: (id: string) => request<Record<string, string>>(`/repos/${id}/manifests`),
    issues: (
      id: string,
      options?: { state?: "open" | "closed" | "all"; labels?: string[]; limit?: number }
    ) => {
      const params = new URLSearchParams();
      if (options?.state) params.set("state", options.state);
      if (options?.labels && options.labels.length > 0)
        params.set("labels", options.labels.join(","));
      if (options?.limit) params.set("limit", String(options.limit));
      const qs = params.toString();
      return request<RepositoryIssue[]>(`/repos/${id}/issues${qs ? `?${qs}` : ""}`);
    },
  },

  projects: {
    list: () => request<Project[]>("/projects"),
    create: (data: { name: string; description?: string; repoIds?: string[] }) =>
      request<Project>("/projects", { method: "POST", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ ok: boolean }>(`/projects/${id}`, { method: "DELETE" }),
    addRepo: (id: string, repoId: string) =>
      request<Project>(`/projects/${id}/repos`, {
        method: "POST",
        body: JSON.stringify({ repoId }),
      }),
    removeRepo: (id: string, repoId: string) =>
      request<Project>(`/projects/${id}/repos/${repoId}`, { method: "DELETE" }),
  },

  credentials: {
    list: () =>
      request<{
        encryptionConfigured: boolean;
        credentials: Array<{
          kind: string;
          connected: boolean;
          version: string | null;
          updatedAt: string | null;
          error: string | null;
        }>;
      }>("/credentials"),
    setOpencode: (apiKey: string) =>
      request<{ kind: string; connected: boolean }>("/credentials/opencode", {
        method: "PUT",
        body: JSON.stringify({ apiKey }),
      }),
    removeOpencode: () =>
      request<{ kind: string; connected: boolean }>("/credentials/opencode", {
        method: "DELETE",
      }),
  },

  tasks: {
    list: (repoId?: string, status?: string) => {
      const params = new URLSearchParams();
      if (repoId) params.set("repo_id", repoId);
      if (status) params.set("status", status);
      const qs = params.toString();
      return request<TaskWithRun[]>(`/tasks${qs ? `?${qs}` : ""}`);
    },
    poll: (repoId?: string, focusedTaskId?: string, focusedLogsAfterId?: number) => {
      const params = new URLSearchParams();
      if (repoId) params.set("repo_id", repoId);
      if (focusedTaskId) params.set("focused_task_id", focusedTaskId);
      if (focusedLogsAfterId && focusedLogsAfterId > 0) {
        params.set("focused_logs_after_id", String(focusedLogsAfterId));
      }
      const qs = params.toString();
      return request<TaskPollResponse>(`/tasks/poll${qs ? `?${qs}` : ""}`);
    },
    archiveDone: (repoId?: string) => {
      const qs = repoId ? `?repo_id=${repoId}` : "";
      return request<{ archived: number }>(`/tasks/archive-done${qs}`, { method: "POST" });
    },
    clearFailed: (repoId?: string) => {
      const qs = repoId ? `?repo_id=${repoId}` : "";
      return request<{ deleted: number }>(`/tasks/clear-failed${qs}`, { method: "POST" });
    },
    retryFailed: (repoId?: string) => {
      const qs = repoId ? `?repo_id=${repoId}` : "";
      return request<{ retried: number }>(`/tasks/retry-failed${qs}`, { method: "POST" });
    },
    get: (id: string) => request<TaskWithRun>(`/tasks/${id}`),
    create: (data: CreateTaskRequest) =>
      request<Task>("/tasks", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: UpdateTaskRequest) =>
      request<Task>(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ ok: boolean }>(`/tasks/${id}`, { method: "DELETE" }),
    approve: (id: string) => request<{ ok: boolean }>(`/tasks/${id}/approve`, { method: "POST" }),
    reject: (id: string) =>
      request<{ ok: boolean }>(`/tasks/${id}/approve/reject`, { method: "POST" }),
    launch: (id: string, data?: LaunchTaskRequest) =>
      request<AgentRun>(`/tasks/${id}/launch`, {
        method: "POST",
        body: JSON.stringify(data ?? {}),
      }),
    /** `engine` hands the conversation to another harness; `model` switches the next turn's model. */
    message: (id: string, message: string, next: { model?: string; engine?: string } = {}) =>
      request<AgentRun>(`/tasks/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          message,
          ...(next.model ? { model: next.model } : {}),
          ...(next.engine ? { engine: next.engine } : {}),
        }),
      }),
    /** Undo a turn and the ones after it; returns the undone turn's message to edit and resend. */
    rewind: (id: string, runId: string) =>
      request<{ rewound: string[]; message: string }>(`/tasks/${id}/rewind`, {
        method: "POST",
        body: JSON.stringify({ runId }),
      }),
    cancel: (id: string) => request<{ ok: boolean }>(`/tasks/${id}/cancel`, { method: "POST" }),
    /** Tool calls of a supervised session waiting for the operator. */
    approvals: (id: string) => request<ToolApproval[]>(`/tasks/${id}/approvals`),
    answerApproval: (id: string, approvalId: string, reply: ApprovalReply) =>
      request<{ ok: boolean }>(`/tasks/${id}/approvals/${encodeURIComponent(approvalId)}`, {
        method: "POST",
        body: JSON.stringify({ reply }),
      }),
    /** Questions the agent asked mid-turn and is waiting on. */
    questions: (id: string) => request<PendingQuestion[]>(`/tasks/${id}/questions`),
    answerQuestion: (id: string, questionId: string, reply: QuestionAnswers | "skip") =>
      request<{ ok: boolean }>(`/tasks/${id}/questions/${encodeURIComponent(questionId)}`, {
        method: "POST",
        body: JSON.stringify(reply === "skip" ? { skip: true } : { answers: reply }),
      }),
    unblock: (id: string) => request<{ ok: boolean }>(`/tasks/${id}/unblock`, { method: "POST" }),
    retry: (id: string, data?: LaunchTaskRequest) =>
      request<AgentRun>(`/tasks/${id}/retry`, {
        method: "POST",
        body: JSON.stringify(data ?? {}),
      }),
    retryPR: (id: string) =>
      request<{ prUrl: string }>(`/tasks/${id}/retry-pr`, {
        method: "POST",
        timeoutMs: PR_PUBLISH_TIMEOUT_MS,
      }),
    /** Commit, push and open (or update) the PR of a conversational session. */
    pullRequest: (id: string, data: { title?: string; body?: string } = {}) =>
      request<{ prUrl: string; branch: string; created: boolean }>(`/tasks/${id}/pull-request`, {
        method: "POST",
        body: JSON.stringify(data),
        timeoutMs: PR_PUBLISH_TIMEOUT_MS,
      }),
    clone: (id: string) => request<Task>(`/tasks/${id}/clone`, { method: "POST" }),
    attach: (id: string, data: string) =>
      request<{ path: string }>(`/tasks/${id}/attachments`, {
        method: "POST",
        body: JSON.stringify({ data }),
      }),
    runs: (id: string) => request<AgentRun[]>(`/tasks/${id}/runs`),
    artifacts: (id: string) => request<TaskArtifact[]>(`/tasks/${id}/artifacts`),
    diff: (id: string, turn?: string) =>
      request<DiffSummary>(`/tasks/${id}/diff${turn ? `?turn=${encodeURIComponent(turn)}` : ""}`),
    diffFile: (id: string, path: string, turn?: string) =>
      request<{ patch: string }>(
        `/tasks/${id}/diff/file?path=${encodeURIComponent(path)}${turn ? `&turn=${encodeURIComponent(turn)}` : ""}`
      ),
    matchedSkills: (id: string) => request<string[]>(`/tasks/${id}/matched-skills`),
    previewPrompt: (id: string) =>
      request<{ prompt: string }>(`/tasks/${id}/preview-prompt`, { method: "POST" }),
    getMemory: (id: string, scope: "shared" | "task" = "task") =>
      request<{ memory: any; scope: string; needsCompaction: boolean }>(
        `/tasks/${id}/memory?scope=${scope}`
      ),
    updateMemory: (id: string, scope: "shared" | "task", content: string, compactedAt?: string) =>
      request<{ memory: any; needsCompaction: boolean }>(`/tasks/${id}/memory`, {
        method: "PUT",
        body: JSON.stringify({ scope, content, compactedAt }),
      }),
    downloadUrl: (id: string) => `${apiBase()}/tasks/${id}/download`,
    openEditor: (id: string) =>
      request<{ ok: boolean; path?: string }>(`/tasks/${id}/open-editor`, { method: "POST" }),
    getTaskPath: (id: string) =>
      request<{ ok: boolean; path?: string }>(`/tasks/${id}/open-editor?onlyPath=true`, {
        method: "POST",
      }),
    importFromIssues: (
      repoId: string,
      issues: {
        id: string;
        number: number;
        title: string;
        body: string | null;
        labels: string[];
        url: string;
      }[],
      autoLabel?: string
    ) =>
      request<{ created: { id: string; title: string; number: number }[]; count: number }>(
        "/tasks/bulk/from-issues",
        {
          method: "POST",
          body: JSON.stringify({ repoId, issues, autoLabel }),
        }
      ),
  },

  workspaces: {
    list: () => request<Workspace[]>("/workspaces"),
    get: (id: string) => request<Workspace>(`/workspaces/${id}`),
    create: (data: { name: string; slug: string; description?: string }) =>
      request<Workspace>("/workspaces", { method: "POST", body: JSON.stringify(data) }),
  },

  reviews: {
    listRounds: (taskId: string) => request<{ rounds: any[] }>(`/reviews/${taskId}/rounds`),
    getRound: (taskId: string, roundId: string) =>
      request<{ round: any; issues: any[] }>(`/reviews/${taskId}/rounds/${roundId}`),
    createRound: (taskId: string, roundNumber: number) =>
      request<{ round: any }>(`/reviews/${taskId}/rounds`, {
        method: "POST",
        body: JSON.stringify({ roundNumber }),
      }),
    listIssues: (taskId: string, status?: string) => {
      const qs = status ? `?status=${status}` : "";
      return request<{ issues: any[]; grouped: Record<string, any[]> }>(
        `/reviews/${taskId}/issues${qs}`
      );
    },
    getIssue: (taskId: string, issueId: string) =>
      request<{ issue: any }>(`/reviews/${taskId}/issues/${issueId}`),
    createIssue: (taskId: string, roundId: string, data: any) =>
      request<{ issue: any }>(`/reviews/${taskId}/rounds/${roundId}/issues`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateIssue: (taskId: string, issueId: string, data: any) =>
      request<{ issue: any }>(`/reviews/${taskId}/issues/${issueId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteIssue: (taskId: string, issueId: string) =>
      request<{ success: boolean }>(`/reviews/${taskId}/issues/${issueId}`, {
        method: "DELETE",
      }),
  },

  runs: {
    logs: (id: string) => request<AgentLog[]>(`/runs/${id}/logs`),
    /** One page of a run's typed tool calls, after the given item id. */
    toolItems: (id: string, after = 0, limit = 200) =>
      request<RunToolItem[]>(`/runs/${id}/tool-items?after=${after}&limit=${limit}`),
  },

  runtimes: {
    list: () => request<RuntimeOverview[]>("/runtimes"),
  },

  inbox: {
    list: () => request<InboxItem[]>("/inbox"),
  },

  sessions: {
    /** Local CLI sessions (OpenCode, Claude Code, Antigravity) as kanban cards. */
    list: (options: { source?: SessionSource; limit?: number; refresh?: boolean } = {}) => {
      const params = new URLSearchParams();
      if (options.source) params.set("source", options.source);
      if (options.limit !== undefined) params.set("limit", String(options.limit));
      if (options.refresh) params.set("refresh", "true");
      const query = params.toString();
      return request<SessionBoardResponse>(`/sessions${query ? `?${query}` : ""}`);
    },
    /**
     * Terminal the app opened for a session started outside vibe-code. We cannot attach
     * to the CLI's own PTY, so "start" opens a fresh terminal in the session's directory
     * and resumes it there.
     */
    terminal: {
      state: (source: SessionSource, sessionId: string) =>
        request<ExternalTerminal | null>(
          `/sessions/${encodeURIComponent(source)}/${encodeURIComponent(sessionId)}/terminal`
        ),
      start: (source: SessionSource, sessionId: string, size: { cols?: number; rows?: number }) =>
        request<{ id: string; cwd: string }>(
          `/sessions/${encodeURIComponent(source)}/${encodeURIComponent(sessionId)}/terminal`,
          { method: "POST", body: JSON.stringify(size) }
        ),
      stop: (source: SessionSource, sessionId: string) =>
        request<{ stopped: boolean }>(
          `/sessions/${encodeURIComponent(source)}/${encodeURIComponent(sessionId)}/terminal`,
          { method: "DELETE" }
        ),
    },
  },

  terminal: {
    /** Every live terminal (with a screen preview), for the unified Terminals view. */
    list: () => request<TerminalLiveSession[]>("/terminal"),
    state: (taskId: string) => request<TerminalState>(`/terminal/${taskId}/state`),
    start: (taskId: string, data: TerminalStartRequest = {}) =>
      request<TerminalState>(`/terminal/${taskId}/start`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    stop: (taskId: string) =>
      request<{ stopped: boolean }>(`/terminal/${taskId}/stop`, { method: "POST" }),
    /** What the task would get if started now; pass `skills` to preview a manual pick. */
    previewSkills: (taskId: string, skills?: string[]) =>
      request<SkillPlan>(`/terminal/${taskId}/skills/preview`, {
        method: "POST",
        body: JSON.stringify(skills ? { skills } : {}),
      }),
    /** An explicit list makes the plan manual; `{ mode: "auto" }` hands the choice back. */
    setSkills: (taskId: string, choice: { skills: string[] } | { mode: "auto" }) =>
      request<TerminalState>(`/terminal/${taskId}/skills`, {
        method: "PUT",
        body: JSON.stringify(choice),
      }),
    finish: (taskId: string) => request<Task>(`/terminal/${taskId}/finish`, { method: "POST" }),
  },

  engines: {
    list: () => request<EngineInfo[]>("/engines"),
    models: (name: string) => request<string[]>(`/engines/${name}/models`),
    harnessModels: (name: string) =>
      request<HarnessModel[]>(`/engines/${encodeURIComponent(name)}/harness-models`),
    doctor: (name: string) =>
      request<EngineDoctorReport>(`/engines/${encodeURIComponent(name)}/doctor`),
  },

  push: {
    config: () => request<PushConfig>("/push/config"),
    subscribe: (body: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
      request<{ subscribed: boolean }>("/push/subscribe", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    unsubscribe: (endpoint: string) =>
      request<{ removed: number }>("/push/unsubscribe", {
        method: "POST",
        body: JSON.stringify({ endpoint }),
      }),
    test: () => request<PushSendResult>("/push/test", { method: "POST" }),
  },

  agentTemplates: {
    list: () => request<AgentTemplate[]>("/agent-templates"),
    get: (slug: string) => request<AgentTemplate>(`/agent-templates/${slug}`),
  },

  settings: {
    get: () => request<SettingsResponse>("/settings"),
    update: (data: UpdateSettingsRequest) =>
      request<{ ok: boolean }>("/settings", { method: "PUT", body: JSON.stringify(data) }),
    testConnection: (provider: "github" | "gitlab") =>
      request<TestConnectionResult>(`/settings/test/${provider}`, { method: "POST" }),
    litellmHealth: () =>
      request<{ ok: boolean; baseUrl: string; models?: string[] }>("/settings/litellm/health"),
    runner: {
      get: () => request<AgentRunnerStatus>("/settings/runner"),
    },
  },

  lanes: {
    get: () => request<LaneSettings>("/lanes"),
    update: (data: UpdateLaneSettingsRequest) =>
      request<LaneSettings>("/lanes", { method: "PUT", body: JSON.stringify(data) }),
    sync: () => request<LaneSettings>("/lanes/sync", { method: "POST" }),
  },

  prStatus: {
    /** Live PR state per task id (CI, reviews, comments); null when the task has no GitHub PR. */
    list: (taskIds: string[]) =>
      request<Record<string, PrStatus | null>>(
        `/pr-status?ids=${encodeURIComponent(taskIds.join(","))}`
      ),
  },

  prompts: {
    list: () => request<PromptTemplate[]>("/prompts"),
    create: (data: CreatePromptTemplateRequest) =>
      request<PromptTemplate>("/prompts", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: Partial<CreatePromptTemplateRequest>) =>
      request<PromptTemplate>(`/prompts/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ ok: boolean }>(`/prompts/${id}`, { method: "DELETE" }),
  },

  schedules: {
    listAll: () => request<TaskScheduleWithTask[]>(`/tasks/schedules`),
    get: (taskId: string) => request<TaskSchedule | null>(`/tasks/${taskId}/schedule`),
    upsert: (taskId: string, data: UpsertScheduleRequest) =>
      request<TaskSchedule>(`/tasks/${taskId}/schedule`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    remove: (taskId: string) =>
      request<{ ok: boolean }>(`/tasks/${taskId}/schedule`, { method: "DELETE" }),
    toggle: (taskId: string, enabled: boolean) =>
      request<TaskSchedule>(`/tasks/${taskId}/schedule/toggle`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      }),
    runNow: (taskId: string) =>
      request<AgentRun>(`/tasks/${taskId}/schedule/run-now`, { method: "POST" }),
  },

  stats: {
    get: () => request<StatsResponse>("/stats"),
    skills: () =>
      request<SkillEffectiveness[]>("/stats/skills").then((r) =>
        Array.isArray(r) ? r : ((r as { data: SkillEffectiveness[] }).data ?? [])
      ),
    engines: () =>
      request<EngineEffectiveness[]>("/stats/engines").then((r) =>
        Array.isArray(r) ? r : ((r as { data: EngineEffectiveness[] }).data ?? [])
      ),
  },

  skills: {
    index: () => request<SkillsIndex>("/skills"),
    content: (filePath: string) =>
      request<{ content: string }>(`/skills/content?path=${encodeURIComponent(filePath)}`),
    refresh: () =>
      request<{ skills: number; rules: number; agents: number; workflows: number }>(
        "/skills/refresh",
        { method: "POST" }
      ),
    manifests: () => request<Record<string, string>>("/skills/manifests"),
    registry: {
      list: () =>
        request<RegistryAssetRecord[]>("/skills/registry").then((records) =>
          records.map((record) => record.name)
        ),
      install: (repoPath: string) =>
        request<{ name: string; path: string }>("/skills/registry/install", {
          method: "POST",
          body: JSON.stringify({ repoPath }),
        }),
      uninstall: (name: string) =>
        request<{ success: true }>(`/skills/registry/${encodeURIComponent(name)}`, {
          method: "DELETE",
        }),
    },
    plugins: {
      list: () => request<RegistryAssetRecord[]>("/skills/registry"),
      catalog: (repo: string, ref?: string) =>
        request<RemotePluginCatalog>(
          `/skills/remote/catalog?${new URLSearchParams({ repo, ...(ref ? { ref } : {}) })}`
        ),
      import: (repo: string, commit: string, path: string) =>
        request<RegistryAssetRecord>("/skills/remote/import", {
          method: "POST",
          body: JSON.stringify({ repo, commit, path }),
        }),
      content: (id: string) =>
        request<{ content: string }>(`/skills/registry/${encodeURIComponent(id)}/content`),
      approve: (id: string) =>
        request<RegistryAssetRecord>(`/skills/registry/${encodeURIComponent(id)}/approve`, {
          method: "POST",
        }),
      reject: (id: string) =>
        request<RegistryAssetRecord>(`/skills/registry/${encodeURIComponent(id)}/reject`, {
          method: "POST",
        }),
    },
  },

  changelog: {
    get: () => request<{ content: string }>("/changelog"),
  },

  health: () => request<{ ok: boolean; version: string }>("/health"),

  templates: {
    list: () => request<string[]>("/templates"),
    export: (name: string) =>
      request<{ ok: boolean; name: string }>("/templates/export", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    import: (name: string, overwrite?: boolean) =>
      request<{ ok: boolean; imported: string }>("/templates/import", {
        method: "POST",
        body: JSON.stringify({ name, overwrite }),
      }),
    downloadUrl: (name: string) => `${apiBase()}/templates/${name}/download`,
  },
};
