import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db";
import { UnsafeRepoNameError } from "../db/queries";
import type { GitService } from "../git/git-service";
import {
  asForbiddenResponse,
  enforceRepoAccess,
  resolveAccessContext,
} from "../security/access-control";
import { RepoSkillsLoader } from "../skills/repo-loader";
import type { BroadcastHub } from "../ws/broadcast";

const createRepoSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Repository URL or path is required")
    .refine((url) => !url.startsWith("-"), "Repository URL or path cannot start with '-'"),
});

const createRemoteRepoSchema = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().default(""),
  isPrivate: z.boolean().default(false),
});

/** One page of the remote repo picker; the client asks for the next page while `length === limit`. */
const remotePageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

const purgeLocalClonesSchema = z.object({
  confirm: z.literal(true),
});

const PROVIDER_LABEL = { github: "GitHub", gitlab: "GitLab" } as const;

/** 409 + a message the UI can turn into "connect your account", instead of a generic 500. */
function providerNotConfigured(provider: "github" | "gitlab") {
  return {
    error: "provider_not_configured",
    message: `${PROVIDER_LABEL[provider]} is not connected. Add an access token in Settings → ${PROVIDER_LABEL[provider]}.`,
  };
}

/** Positive, bounded page size; negative SQLite LIMIT would mean "no limit". */
export function clampLimit(raw: string | undefined, fallback = 50, max = 100): number {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
}

export function createReposRouter(db: Db, git: GitService, hub: BroadcastHub) {
  const router = new Hono();

  /** Response to send when the caller may not touch this repo; null when allowed. */
  async function repoAccessDenial(c: Context, repoId: string) {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceRepoAccess(db, access.context, repoId);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    return null;
  }

  function adoptLegacyRepos(workspaceId: string): void {
    db.raw
      .prepare(
        "UPDATE repositories SET workspace_id = ?, updated_at = datetime('now') WHERE workspace_id IS NULL"
      )
      .run(workspaceId);
  }

  router.get("/", async (c) => {
    const access = await resolveAccessContext(c, db);
    const workspaceId =
      access.ok && access.context?.workspaceId ? access.context.workspaceId : undefined;
    if (workspaceId) adoptLegacyRepos(workspaceId);
    const repos = db.repos.list(workspaceId);
    return c.json({ data: repos });
  });

  router.post("/", async (c) => {
    const body = await c.req.json();
    const parsed = createRepoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }
    try {
      const isRepoSource = await git.isRepoSource(parsed.data.url);
      if (!isRepoSource) {
        return c.json(
          {
            error: "validation",
            message: "Repository source must be a reachable Git URL or an existing local Git path",
          },
          400
        );
      }

      const access = await resolveAccessContext(c, db);
      const workspaceId =
        access.ok && access.context?.workspaceId ? access.context.workspaceId : undefined;

      // Auto-detect default branch
      const defaultBranch = await git.detectDefaultBranch(parsed.data.url);
      const repo = db.repos.create({ url: parsed.data.url, defaultBranch, workspaceId });

      // Clone in background — respond immediately, update status async
      (async () => {
        try {
          const cloning = db.repos.updateStatus(repo.id, "cloning");
          if (cloning) hub.broadcastAll({ type: "repo_updated", repo: cloning });
          const localPath = await git.cloneRepo(parsed.data.url, repo.name);
          const ready = db.repos.updateStatus(repo.id, "ready", localPath);
          if (ready) hub.broadcastAll({ type: "repo_updated", repo: ready });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const failed = db.repos.updateStatus(repo.id, "error", null, msg);
          if (failed) hub.broadcastAll({ type: "repo_updated", repo: failed });
        }
      })();

      return c.json({ data: { ...repo, status: "cloning" } }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg?.includes("UNIQUE")) {
        return c.json({ error: "conflict", message: "Repository already exists" }, 409);
      }
      if (err instanceof UnsafeRepoNameError) {
        return c.json({ error: "validation", message: err.message }, 400);
      }
      throw err as Error;
    }
  });

  router.get("/github/list", async (c) => {
    const page = remotePageSchema.safeParse(c.req.query());
    if (!page.success) return c.json({ error: "validation", message: page.error.message }, 400);
    if (!git.isProviderConfigured("github")) {
      return c.json(providerNotConfigured("github"), 409);
    }
    try {
      const repos = await git.listRemoteRepos("github", page.data.limit, page.data.offset);
      return c.json({ data: repos });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "github_error", message: msg }, 500);
    }
  });

  router.get("/github/search", async (c) => {
    const q = c.req.query("q")?.trim();
    if (!q) return c.json({ data: [] });
    const page = remotePageSchema.safeParse(c.req.query());
    if (!page.success) return c.json({ error: "validation", message: page.error.message }, 400);
    if (!git.isProviderConfigured("github")) {
      return c.json(providerNotConfigured("github"), 409);
    }
    try {
      const repos = await git.searchRemoteRepos("github", q, page.data.limit, page.data.offset);
      return c.json({ data: repos });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "github_error", message: msg }, 500);
    }
  });

  router.post("/github/create", async (c) => {
    const body = await c.req.json();
    const parsed = createRemoteRepoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }
    try {
      const ghRepo = await git.createRemoteRepo(
        "github",
        parsed.data.name,
        parsed.data.description,
        parsed.data.isPrivate
      );
      return c.json({ data: ghRepo });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "github_error", message: msg }, 500);
    }
  });

  // GitLab provider routes
  router.get("/gitlab/list", async (c) => {
    if (!git.isProviderConfigured("gitlab")) {
      return c.json(providerNotConfigured("gitlab"), 409);
    }
    try {
      const repos = await git.listRemoteRepos("gitlab", 20);
      return c.json({ data: repos });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "gitlab_error", message: msg }, 500);
    }
  });

  router.get("/gitlab/search", async (c) => {
    const q = c.req.query("q")?.trim();
    if (!q) return c.json({ data: [] });
    if (!git.isProviderConfigured("gitlab")) {
      return c.json(providerNotConfigured("gitlab"), 409);
    }
    try {
      const repos = await git.searchRemoteRepos("gitlab", q, 20);
      return c.json({ data: repos });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "gitlab_error", message: msg }, 500);
    }
  });

  router.post("/gitlab/create", async (c) => {
    const body = await c.req.json();
    const parsed = createRemoteRepoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }
    try {
      const glRepo = await git.createRemoteRepo(
        "gitlab",
        parsed.data.name,
        parsed.data.description,
        parsed.data.isPrivate
      );
      return c.json({ data: glRepo });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "gitlab_error", message: msg }, 500);
    }
  });

  router.get("/:id", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    return c.json({ data: repo });
  });

  // Per-project defaults for new sessions (engine + model, e.g. "litellm/gpt-4o#high").
  const modelRef = z
    .string()
    .trim()
    .max(200)
    .regex(/^[\w.@:-]+\/[\w./@:+-]+(#[\w-]+)?$/, "Use provider/model[#effort]");
  const updateDefaultsSchema = z.object({
    defaultEngine: z
      .string()
      .trim()
      .max(64)
      .regex(/^[\w-]+$/)
      .nullable()
      .optional(),
    defaultModel: modelRef.nullable().optional(),
  });
  router.patch("/:id", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceRepoAccess(db, access.context, repo.id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    const parsed = updateDefaultsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "validation", message: parsed.error.message }, 400);
    const updated = db.repos.updateDefaults(repo.id, parsed.data);
    if (updated) hub.broadcastAll({ type: "repo_updated", repo: updated });
    return c.json({ data: updated });
  });

  router.get("/:id/branches", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;

    try {
      const branches = await git.listRemoteBranches(repo);
      const sorted = [repo.defaultBranch, ...branches.filter((b) => b !== repo.defaultBranch)];
      return c.json({ data: sorted });
    } catch (err: any) {
      return c.json({ error: "git_error", message: err.message }, 500);
    }
  });

  router.delete("/:id/local-clone", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    if (!repo.localPath) {
      return c.json({ error: "invalid_state", message: "Repository has no local clone" }, 400);
    }

    const runningTask = db.tasks.list(repo.id).find((task) => task.status === "in_progress");
    if (runningTask) {
      return c.json(
        { error: "conflict", message: "Cannot delete local clone while tasks are running" },
        409
      );
    }

    await git.deleteLocalRepo(repo.localPath, repo.name);
    const updated = db.repos.updateStatus(repo.id, "pending", null, null);
    if (updated) hub.broadcastAll({ type: "repo_updated", repo: updated });
    return c.json({ data: updated });
  });

  router.post("/local-clones/purge", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = purgeLocalClonesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "validation", message: parsed.error.message }, 400);
    }

    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const repos = db.repos.list(access.context.workspaceId ?? undefined);
    let deleted = 0;
    let skipped = 0;

    for (const repo of repos) {
      if (!repo.localPath) {
        skipped++;
        continue;
      }

      const hasRunningTask = db.tasks.list(repo.id).some((task) => task.status === "in_progress");
      if (hasRunningTask) {
        skipped++;
        continue;
      }

      await git.deleteLocalRepo(repo.localPath, repo.name);
      const updated = db.repos.updateStatus(repo.id, "pending", null, null);
      if (updated) hub.broadcastAll({ type: "repo_updated", repo: updated });
      deleted++;
    }

    return c.json({ data: { deleted, skipped } });
  });

  router.delete("/:id", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const error = access.error;
      if (error) return c.json(asForbiddenResponse(error), error.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const decision = enforceRepoAccess(db, access.context, repo.id);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);

    const runningTask = db.tasks.list(repo.id).find((task) => task.status === "in_progress");
    if (runningTask) {
      return c.json(
        { error: "conflict", message: "Cannot remove repository while tasks are running" },
        409
      );
    }

    db.repos.remove(c.req.param("id"));
    return c.json({
      data: {
        ok: true,
        scope: "local_catalog_only",
        remoteDeleted: false,
      },
    });
  });

  router.post("/:id/refresh", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    db.repos.updateStatus(repo.id, "pending");
    return c.json({ data: { ok: true } });
  });

  // GET /api/repos/:id/issues — list issues from the remote repo
  router.get("/:id/issues", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;

    const state = c.req.query("state") as "open" | "closed" | "all" | undefined;
    const labelsParam = c.req.query("labels");
    const labels = labelsParam ? labelsParam.split(",").filter(Boolean) : undefined;
    const limit = clampLimit(c.req.query("limit"));

    try {
      const issues = await git.listIssues(repo.url, { state, labels, limit });
      return c.json({ data: issues });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "issues_error", message: msg }, 500);
    }
  });

  // M4.5: Review findings for a repository
  router.get("/:id/findings", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    const limit = clampLimit(c.req.query("limit"));
    const findings = db.findings.listByRepo(repo.id, limit);
    return c.json({ data: findings });
  });

  // M6.5: Skills scoped to a repository's .vibe-code directory
  router.get("/:id/skills", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    if (!repo.localPath)
      return c.json({ data: { skills: [], rules: [], agents: [], workflows: [] } });
    try {
      const loader = new RepoSkillsLoader(repo.localPath);
      const index = await loader.load();
      return c.json({ data: index });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "load_error", message: msg }, 500);
    }
  });

  router.get("/:id/manifests", async (c) => {
    const repo = db.repos.getById(c.req.param("id"));
    if (!repo) return c.json({ error: "not_found", message: "Repository not found" }, 404);
    const denied = await repoAccessDenial(c, repo.id);
    if (denied) return denied;
    try {
      const barePath = git.getBarePath(repo.name, repo.url);
      const loader = new RepoSkillsLoader(repo.localPath ?? barePath);
      const manifests = await loader.loadManifestsFromGit(barePath);

      // Also load worktree manifests if there's a recent run with worktreePath
      const recentRun = db.runs.getLatestByRepo(repo.id);
      if (recentRun?.worktreePath) {
        try {
          const worktreeManifests = await loader.loadWorktreeManifests(recentRun.worktreePath);
          for (const [k, v] of Object.entries(worktreeManifests)) {
            manifests[k] = v;
          }
        } catch {
          // Best effort
        }
      }

      return c.json({ data: manifests });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "load_error", message: msg }, 500);
    }
  });

  return router;
}
