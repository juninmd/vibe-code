import { Hono } from "hono";
import { resolveOpencodeBinary } from "../agents/engines/opencode";
import { inspectOpenCode } from "../agents/engines/opencode-doctor";
import type { Orchestrator } from "../agents/orchestrator";
import type { EngineRegistry } from "../agents/registry";
import { getCurrentUser } from "../auth";
import type { Db } from "../db";
import { readAccountCredential } from "../security/account-credentials";
import { harnessModels } from "../terminal/model-catalog";
import { withModelCatalog } from "../terminal/model-catalog-cache";

export function createEnginesRouter(registry: EngineRegistry, orchestrator: Orchestrator, db: Db) {
  const router = new Hono();

  /** Catalog per engine and account; the account decides which provider key is used. */
  const catalogFor = (name: string, accountId: string | null, options: { goApiKey?: string }) =>
    withModelCatalog(`${name}:${accountId ?? "anonymous"}`, () =>
      harnessModels(name, registry, options)
    );

  router.get("/:name/harness-models", async (c) => {
    const name = c.req.param("name");
    if (!["opencode", "claude-code"].includes(name))
      return c.json({ error: "Harness não suportado." }, 400);
    // The provider key is per account; the catalog must use the one the run will use.
    const accountId = getCurrentUser(db, c)?.accountId ?? null;
    let goApiKey: string | undefined;
    if (accountId) {
      try {
        goApiKey = readAccountCredential(db, accountId, "opencode_go") ?? undefined;
      } catch {
        goApiKey = undefined;
      }
    }
    try {
      return c.json({ data: await catalogFor(name, accountId, { goApiKey }) });
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : "Catálogo indisponível." },
        503
      );
    }
  });

  router.get("/", async (c) => {
    const activeRuns = orchestrator.getActiveRunEngines();
    const engines = await registry.listEngines(activeRuns);
    return c.json({ data: engines });
  });

  router.get("/:name/doctor", async (c) => {
    const name = c.req.param("name");
    if (name !== "opencode")
      return c.json({ error: "Diagnóstico não disponível para este harness." }, 400);
    const accountId = getCurrentUser(db, c)?.accountId;
    let goApiKey: string | undefined;
    if (accountId) {
      try {
        goApiKey = readAccountCredential(db, accountId, "opencode_go") ?? undefined;
      } catch {
        goApiKey = undefined;
      }
    }
    const report = await inspectOpenCode({
      binary: resolveOpencodeBinary(),
      goApiKey,
      listModels: (options) => catalogFor("opencode", accountId ?? null, options),
    });
    return c.json({ data: report });
  });

  router.get("/:name/models", async (c) => {
    try {
      const models = await registry.listModels(c.req.param("name"));
      return c.json({ data: models });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: "list_models_failed", message: msg }, 500);
    }
  });

  return router;
}
