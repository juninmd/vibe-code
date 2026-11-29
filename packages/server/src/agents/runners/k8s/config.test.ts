import { describe, expect, it } from "bun:test";
import { k8sProblems, runnerSettings, toK8sConfig } from "./config";

const cluster = { KUBERNETES_SERVICE_HOST: "10.0.0.1" };

describe("runner settings", () => {
  it("starts local outside a cluster, sized from env", () => {
    expect(runnerSettings({}).runner).toBe("local");
    const seeded = runnerSettings({
      VIBE_K8S_RUNNER_IMAGE: "img",
      VIBE_K8S_IDLE_MINUTES: "abc",
    });
    expect(seeded.image).toBe("img");
    expect(seeded.idleMinutes).toBe(15);
    expect(seeded.forwardGitHubToken).toBe(true);
    expect(runnerSettings({ VIBE_K8S_FORWARD_GITHUB_TOKEN: "false" }).forwardGitHubToken).toBe(
      false
    );
  });

  it("is decided by the deployment: a pod per user in a cluster, local outside", () => {
    expect(runnerSettings(cluster).runner).toBe("k8s");
    expect(runnerSettings({ ...cluster, VIBE_AGENT_RUNNER: "local" }).runner).toBe("local");
    expect(runnerSettings({ VIBE_AGENT_RUNNER: "k8s" }).runner).toBe("k8s");
  });
});

describe("k8s readiness", () => {
  const settings = { ...runnerSettings({}), runner: "k8s" as const };

  it("explains every reason k8s cannot run", () => {
    expect(k8sProblems(settings, {}, () => undefined)).toEqual([
      "o servidor não está rodando dentro de um cluster Kubernetes",
      "namespace do pod não encontrado",
      "informe a imagem do runner",
      "informe o PVC de dados",
    ]);
    expect(() => toK8sConfig(settings, "/data", {}, () => undefined)).toThrow("indisponível");
  });

  it("converts minutes and hours to the pod's units", () => {
    const config = toK8sConfig(
      { ...settings, image: "img", pvc: "data", idleMinutes: 2, maxLifetimeHours: 1.5 },
      "/data",
      { ...cluster, VIBE_K8S_NODE_NAME: "node-a" },
      () => "harness-remote"
    );
    expect(config).toMatchObject({
      namespace: "harness-remote",
      idleMs: 120_000,
      maxLifetimeSeconds: 5400,
      nodeName: "node-a",
      skillsClaimName: undefined,
    });
  });
});
