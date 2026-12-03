import { describe, expect, it } from "bun:test";
import { useServeTransport } from "./opencode";

describe("useServeTransport", () => {
  it("keeps serve for a 1.x CLI or an unknown generation", () => {
    expect(useServeTransport("serve", "v1")).toBe(true);
    expect(useServeTransport("serve", null)).toBe(true);
  });

  it("falls back for a 2.x CLI, whose API lives under /api", () => {
    expect(useServeTransport("serve", "v2")).toBe(false);
  });

  it("respects an explicit CLI choice", () => {
    expect(useServeTransport("cli", "v1")).toBe(false);
  });
});
