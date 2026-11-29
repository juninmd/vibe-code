import type { AgentRunnerStatus } from "@vibe-code/shared";
import { Hono } from "hono";
import { runnerSettings } from "../agents/runners/k8s/config";

/** Read-only: where turns run is a deployment fact (a pod per user in a cluster). */
export function createRunnerSettingsRouter(
  status: () => Omit<AgentRunnerStatus, "settings">,
  env: Record<string, string | undefined> = process.env
) {
  const app = new Hono();
  app.get("/", (c) => c.json({ data: { ...status(), settings: runnerSettings(env) } }));
  return app;
}
