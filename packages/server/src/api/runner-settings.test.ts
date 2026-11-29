import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { createRunnerSettingsRouter } from "./runner-settings";

function app(env: Record<string, string> = {}) {
  const status = () => ({ inCluster: !!env.KUBERNETES_SERVICE_HOST, activePods: 0 });
  return new Hono().route("/r", createRunnerSettingsRouter(status, env));
}

describe("runner settings API", () => {
  it("reports the deployment's runner: local outside a cluster, pods inside", async () => {
    const local = await (await app().request("/r")).json();
    expect(local.data.settings.runner).toBe("local");
    const cluster = await (await app({ KUBERNETES_SERVICE_HOST: "10.0.0.1" }).request("/r")).json();
    expect(cluster.data).toMatchObject({ inCluster: true, settings: { runner: "k8s" } });
  });

  it("cannot be changed from Settings any more", async () => {
    const res = await app().request("/r", {
      method: "PUT",
      body: JSON.stringify({ runner: "k8s" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(404);
  });
});
