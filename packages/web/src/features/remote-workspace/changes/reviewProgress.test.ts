import { describe, expect, it } from "vitest";
import { nextUnviewed } from "./reviewProgress";

const paths = ["a", "b", "c", "d"];

describe("nextUnviewed", () => {
  it("skips files already reviewed", () => {
    expect(nextUnviewed(paths, "a", new Set(["b"]))).toBe("c");
  });
  it("wraps to the start so nothing is missed", () => {
    expect(nextUnviewed(paths, "d", new Set(["b"]))).toBe("a");
  });
  it("is null once everything else is viewed", () => {
    expect(nextUnviewed(paths, "a", new Set(["b", "c", "d"]))).toBeNull();
  });
  it("starts from the top when nothing is selected", () => {
    expect(nextUnviewed(paths, undefined, new Set())).toBe("a");
  });
  it("handles an empty list", () => {
    expect(nextUnviewed([], undefined, new Set())).toBeNull();
  });
});
