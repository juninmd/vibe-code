import { describe, expect, it } from "vitest";
import { contextShare, formatTokens } from "./contextMeter";

describe("formatTokens", () => {
  it("shortens counts in the app's language", () => {
    expect(formatTokens(850)).toBe("850");
    expect(formatTokens(42_300)).toBe("42,3 mil");
    expect(formatTokens(200_000)).toBe("200 mil");
    expect(formatTokens(1_200_000)).toBe("1,2 mi");
  });
});

describe("contextShare", () => {
  it("is a clamped percentage, and unknown without a window", () => {
    expect(contextShare(50_000, 200_000)).toBe(25);
    expect(contextShare(250_000, 200_000)).toBe(100);
    expect(contextShare(5, undefined)).toBeUndefined();
    expect(contextShare(5, 0)).toBeUndefined();
  });
});
