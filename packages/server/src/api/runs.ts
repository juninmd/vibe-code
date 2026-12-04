import { Hono } from "hono";
import type { Db } from "../db";
import {
  asForbiddenResponse,
  enforceRunAccess,
  resolveAccessContext,
} from "../security/access-control";

export function createRunsRouter(db: Db) {
  const router = new Hono();

  router.get("/:id/logs", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const runId = c.req.param("id");
    const decision = enforceRunAccess(db, access.context, runId);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);

    const run = db.runs.getById(runId);
    if (!run) return c.json({ error: "not_found", message: "Run not found" }, 404);

    // Non-numeric input must not reach SQL as NaN; fall back to the defaults.
    const limitNum = Number(c.req.query("limit"));
    const limit =
      Number.isFinite(limitNum) && limitNum >= 1 ? Math.min(Math.floor(limitNum), 1000) : 300;
    const afterNum = Number(c.req.query("after"));
    const afterId = Number.isFinite(afterNum) && afterNum >= 0 ? afterNum : null;

    const logs =
      afterId !== null
        ? db.logs.listByRunAfter(run.id, afterId, limit)
        : db.logs.listByRunLatest(run.id, limit);

    return c.json({ data: logs });
  });

  router.get("/:id/tool-items", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const runId = c.req.param("id");
    const decision = enforceRunAccess(db, access.context, runId);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    if (!db.runs.getById(runId)) {
      return c.json({ error: "not_found", message: "Run not found" }, 404);
    }

    // Cursor pagination by item id keeps a long run from loading in one response.
    const after = Math.max(0, Number(c.req.query("after")) || 0);
    const limit = Math.min(Math.max(1, Number(c.req.query("limit")) || 200), 500);
    // Fewer than `limit` items means the client has everything; otherwise it asks after the last id.
    return c.json({ data: db.toolItems.listByRun(runId, after, limit) });
  });

  router.get("/:id/environment", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const runId = c.req.param("id");
    const decision = enforceRunAccess(db, access.context, runId);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    const run = db.runs.getById(runId);
    if (!run) return c.json({ error: "not_found", message: "Run not found" }, 404);

    return c.json({ data: run.environmentId ? db.environments.getById(run.environmentId) : null });
  });

  router.get("/:id/phases", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }

    const runId = c.req.param("id");
    const decision = enforceRunAccess(db, access.context, runId);
    if (decision) return c.json(asForbiddenResponse(decision), decision.status);
    if (!db.runs.getById(runId)) {
      return c.json({ error: "not_found", message: "Run not found" }, 404);
    }

    return c.json({ data: db.runPhases.listByRun(runId) });
  });

  return router;
}
