import { describe, expect, it } from "bun:test";
import { buildOpenCodeDoctorReport, type DoctorFacts } from "./opencode-doctor";

function facts(overrides: Partial<DoctorFacts> = {}): DoctorFacts {
  return {
    binary: "opencode",
    transport: "serve",
    poolEnabled: true,
    goKeyConfigured: false,
    litellmKeyConfigured: false,
    customProviderCount: 0,
    authProviders: [],
    probed: { generation: "v2", version: "2.4.1" },
    probeError: null,
    models: [],
    ...overrides,
  };
}

describe("buildOpenCodeDoctorReport", () => {
  it("reports a ready v2 harness with the subscription catalog", () => {
    const report = buildOpenCodeDoctorReport(
      facts({
        goKeyConfigured: true,
        models: [
          { id: "opencode-go/glm-5", name: "GLM 5", efforts: [] },
          { id: "opencode-go/kimi-k3", name: "Kimi K3", efforts: [] },
          { id: "opencode/big-pickle", name: "Big Pickle", efforts: [] },
        ],
      }),
      new Date("2026-12-02T12:00:00Z")
    );

    expect(report.version).toBe("2.4.1");
    expect(report.generation).toBe("v2");
    // A 2.x CLI is healthy except for the transport, which falls back to CLI.
    expect(report.checks.filter((check) => check.status === "error")).toEqual([]);
    expect(
      report.checks.filter((check) => check.status === "warn").map((check) => check.id)
    ).toEqual(["transport"]);
    const catalog = report.checks.find((check) => check.id === "catalog");
    expect(catalog?.detail).toContain("3 modelos");
    expect(catalog?.detail).toContain("2 da assinatura Go");
  });

  it("explains a missing CLI instead of a generic failure", () => {
    const report = buildOpenCodeDoctorReport(
      facts({
        probed: null,
        probeError: { code: "not_installed", message: "OpenCode CLI (opencode) is not installed." },
      })
    );

    const binary = report.checks.find((check) => check.id === "binary");
    expect(binary?.status).toBe("error");
    expect(binary?.hint).toContain("npm i -g opencode-ai");
  });

  it("warns when no credential source can run a turn", () => {
    const report = buildOpenCodeDoctorReport(facts());

    const auth = report.checks.find((check) => check.id === "auth");
    expect(auth?.status).toBe("warn");
    expect(report.checks.find((check) => check.id === "catalog")?.status).toBe("error");
  });

  it("accepts the CLI auth store as a credential source", () => {
    const report = buildOpenCodeDoctorReport(
      facts({ authProviders: ["anthropic"], models: [{ id: "a/b", name: "b", efforts: [] }] })
    );

    const auth = report.checks.find((check) => check.id === "auth");
    expect(auth?.status).toBe("ok");
    expect(auth?.detail).toContain("anthropic");
  });

  it("treats a catalog with third-party providers as authenticated", () => {
    // OpenCode 2 keeps credentials in its own database; the catalog is the proof.
    const report = buildOpenCodeDoctorReport(
      facts({
        models: [
          { id: "opencode/free-model", name: "free", efforts: [] },
          { id: "opencode-go/glm-5", name: "GLM 5", efforts: [] },
        ],
      })
    );

    const auth = report.checks.find((check) => check.id === "auth");
    expect(auth?.status).toBe("ok");
    expect(auth?.detail).toContain("catálogo autenticado");
  });

  it("does not claim a gateway problem when the default gateway has no key", () => {
    const report = buildOpenCodeDoctorReport(facts({ litellmKeyConfigured: false }));

    expect(report.checks.some((check) => check.id === "gateway")).toBe(false);
  });
});

describe("buildOpenCodeDoctorReport with OpenCode 2.x", () => {
  it("explains the CLI fallback instead of claiming serve works", () => {
    const report = buildOpenCodeDoctorReport(
      facts({ probed: { generation: "v2", version: "2.4.3" } })
    );
    const transport = report.checks.find((item) => item.id === "transport");
    expect(transport?.status).toBe("warn");
    expect(transport?.title).toContain("2.x");
    expect(transport?.detail).toContain("/api");
  });
});
