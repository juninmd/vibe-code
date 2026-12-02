import { describe, expect, it } from "vitest";
import {
  cacheHitPercent,
  contextSeverity,
  contextShare,
  formatExactTokens,
  formatStepCostUsd,
  formatTokens,
  usageBreakdownSegments,
} from "./contextMeterMath";

describe("formatTokens", () => {
  it("shortens counts in the app's language", () => {
    expect(formatTokens(850)).toBe("850");
    expect(formatTokens(42_300)).toBe("42,3 mil");
    expect(formatTokens(200_000)).toBe("200 mil");
    expect(formatTokens(1_200_000)).toBe("1,2 mi");
  });
});

describe("contextShare & contextSeverity", () => {
  it("is a clamped percentage, and unknown without a window", () => {
    expect(contextShare(50_000, 200_000)).toBe(25);
    expect(contextShare(250_000, 200_000)).toBe(100);
    expect(contextShare(5, undefined)).toBeUndefined();
    expect(contextShare(5, 0)).toBeUndefined();
  });

  it("classifies normal, warn (>=80), and critical (>=90) shares", () => {
    expect(contextSeverity(undefined)).toBe("normal");
    expect(contextSeverity(79)).toBe("normal");
    expect(contextSeverity(80)).toBe("warn");
    expect(contextSeverity(89)).toBe("warn");
    expect(contextSeverity(90)).toBe("critical");
  });
});

describe("usageBreakdownSegments, cacheHitPercent & formatStepCostUsd", () => {
  it("builds proportional segments omitting zero-token categories", () => {
    const segments = usageBreakdownSegments({
      input: 2_000,
      cacheRead: 6_000,
      cacheWrite: 0,
      output: 1_500,
      reasoning: 500,
    });
    expect(segments.map((s) => [s.key, s.share])).toEqual([
      ["input", 20],
      ["cacheRead", 60],
      ["output", 15],
      ["reasoning", 5],
    ]);
    expect(usageBreakdownSegments(undefined)).toEqual([]);
  });

  it("computes cache hit percentage and formats exact tokens and step cost with en-US", () => {
    expect(
      cacheHitPercent({ input: 2_000, cacheRead: 8_000, cacheWrite: 0, output: 100, reasoning: 0 })
    ).toBe(80);
    expect(
      cacheHitPercent({ input: 2_000, cacheRead: 0, cacheWrite: 0, output: 100, reasoning: 0 })
    ).toBeUndefined();
    expect(formatExactTokens(42_300)).toBe("42,300");
    expect(formatStepCostUsd(0.0042)).toBe("$0.0042");
    expect(formatStepCostUsd(0.184)).toBe("$0.18");
    expect(formatStepCostUsd(0)).toBeNull();
    expect(formatStepCostUsd(undefined)).toBeNull();
  });
});
