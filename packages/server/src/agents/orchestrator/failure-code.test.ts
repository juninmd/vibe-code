import { describe, expect, it } from "bun:test";
import { classifyFailure } from "./failure-code";

describe("classifyFailure", () => {
  it("separates cancellation from timeout and stall", () => {
    expect(classifyFailure({ message: "", timedOut: false, stalled: false, cancelled: true })).toBe(
      "cancelled"
    );
    expect(classifyFailure({ message: "", timedOut: true, stalled: false, cancelled: false })).toBe(
      "agent_timeout"
    );
    expect(classifyFailure({ message: "", timedOut: false, stalled: true, cancelled: false })).toBe(
      "agent_stalled"
    );
  });

  it("maps provisioning errors to an actionable code", () => {
    const base = { timedOut: false, stalled: false, cancelled: false };
    expect(classifyFailure({ ...base, message: "Verification failed: lint" })).toBe(
      "validation_failed"
    );
    expect(classifyFailure({ ...base, message: "ImagePullBackOff on runner" })).toBe("image_pull");
    expect(classifyFailure({ ...base, message: "pod is unschedulable: insufficient cpu" })).toBe(
      "unschedulable"
    );
    expect(classifyFailure({ ...base, message: "dependency installation failed" })).toBe(
      "install_failed"
    );
    expect(classifyFailure({ ...base, message: "something broke" })).toBe("unknown");
  });
});
