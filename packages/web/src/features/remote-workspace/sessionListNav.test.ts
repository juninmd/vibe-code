import { describe, expect, it } from "vitest";
import { nextFocusIndex } from "./sessionListNav";

describe("nextFocusIndex", () => {
  it("moves one row and stops at the edges", () => {
    expect(nextFocusIndex("ArrowDown", 0, 3)).toBe(1);
    expect(nextFocusIndex("ArrowDown", 2, 3)).toBe(2);
    expect(nextFocusIndex("ArrowUp", 0, 3)).toBe(0);
  });
  it("jumps to the ends", () => {
    expect(nextFocusIndex("Home", 2, 3)).toBe(0);
    expect(nextFocusIndex("End", 0, 3)).toBe(2);
  });
  it("ignores other keys and unknown rows", () => {
    expect(nextFocusIndex("a", 0, 3)).toBeNull();
    expect(nextFocusIndex("ArrowDown", -1, 3)).toBeNull();
    expect(nextFocusIndex("ArrowDown", 0, 0)).toBeNull();
  });
});
