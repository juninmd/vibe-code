import { describe, expect, it } from "vitest";
import type { Session } from "./model";
import { matchesFilters, parsePinned } from "./sessionListPrefs";

const s = (prUrl?: string) => ({ id: "a", prUrl }) as Session;

describe("matchesFilters", () => {
  it("combines filters with AND", () => {
    const f = new Set(["work", "pr"] as const);
    expect(matchesFilters(s("u"), "working", f)).toBe(true);
    expect(matchesFilters(s(), "working", f)).toBe(false);
    expect(matchesFilters(s("u"), "ready", f)).toBe(false);
  });
  it("matches everything with no filter", () => {
    expect(matchesFilters(s(), "idle", new Set())).toBe(true);
  });
});

describe("parsePinned", () => {
  it("survives corrupt storage", () => {
    expect(parsePinned("{oops").size).toBe(0);
    expect(parsePinned('["a",3,"b"]')).toEqual(new Set(["a", "b"]));
    expect(parsePinned(null).size).toBe(0);
  });
});
