import type { PrStatus } from "@vibe-code/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db";
import { fetchPrStatus, PrStatusCache, parsePrUrl } from "../git/pr-status";
import type { ProviderRegistry } from "../git/providers/registry";
import {
  asForbiddenResponse,
  enforceRepoAccess,
  resolveAccessContext,
} from "../security/access-control";

/** Board cards ask for at most this many PRs per call. */
export const MAX_PR_STATUS_IDS = 60;
const FETCH_CONCURRENCY = 6;

const querySchema = z
  .string()
  .min(1)
  .transform((ids) => [...new Set(ids.split(",").filter(Boolean))])
  .pipe(z.array(z.string().max(64)).min(1).max(MAX_PR_STATUS_IDS));

/** `GET /api/pr-status?ids=a,b` — live PR state (CI, reviews, comments) per task id. */
export function createPrStatusRouter(
  db: Db,
  providers: Pick<ProviderRegistry, "getToken">,
  cache = new PrStatusCache(async (prUrl) => {
    const token = providers.getToken("github");
    return token ? fetchPrStatus(token, prUrl) : null;
  })
) {
  const router = new Hono();

  router.get("/", async (c) => {
    const access = await resolveAccessContext(c, db);
    if (!access.ok || !access.context) {
      const decision = access.error;
      if (decision) return c.json(asForbiddenResponse(decision), decision.status);
      return c.json({ error: "unauthorized", message: "Access denied" }, 403);
    }
    const parsed = querySchema.safeParse(c.req.query("ids") ?? "");
    if (!parsed.success) return c.json({ error: "validation", message: parsed.error.message }, 400);

    const context = access.context;
    const data: Record<string, PrStatus | null> = {};
    const visible = parsed.data.flatMap((id) => {
      const task = db.tasks.getById(id);
      return task && !enforceRepoAccess(db, context, task.repoId) ? [task] : [];
    });
    // A few PRs at a time: a cold cache is three GitHub calls per PR.
    for (let i = 0; i < visible.length; i += FETCH_CONCURRENCY) {
      await Promise.all(
        visible.slice(i, i + FETCH_CONCURRENCY).map(async (task) => {
          data[task.id] = task.prUrl && parsePrUrl(task.prUrl) ? await cache.get(task.prUrl) : null;
        })
      );
    }
    return c.json({ data });
  });

  return router;
}
