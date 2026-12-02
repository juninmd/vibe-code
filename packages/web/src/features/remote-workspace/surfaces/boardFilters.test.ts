import type { TaskWithRun } from "@vibe-code/shared";
import { describe, expect, it } from "vitest";
import type { BoardCard } from "./board";
import { filterBoard, matchesBoard, noFilters } from "./boardFilters";

const card = (title: string, prUrl: string | null, draft = false): BoardCard =>
  ({
    task: {
      id: title,
      title,
      description: title,
      tags: [],
      prUrl,
      branchName: `b/${title}`,
    } as unknown as TaskWithRun,
    column: "review",
    activity: { text: "x", tone: "muted" },
    pr: prUrl ? ({ draft } as BoardCard["pr"]) : null,
  }) as BoardCard;

describe("board filters", () => {
  const cols = {
    working: [],
    needs_you: [card("alfa", null)],
    review: [card("beta", "u"), card("gama", "u", true)],
    ready: [],
  };
  it("passes everything with no filter", () => {
    expect(filterBoard(cols, noFilters())).toBe(cols);
  });
  it("filters by text on title and branch", () => {
    expect(matchesBoard(card("beta", "u"), { query: "BET", pr: new Set() })).toBe(true);
    expect(matchesBoard(card("beta", "u"), { query: "zzz", pr: new Set() })).toBe(false);
  });
  it("ORs the PR states and ANDs them with the text", () => {
    const f = { query: "", pr: new Set(["draft", "none"] as const) };
    const out = filterBoard(cols, f);
    expect(out.needs_you).toHaveLength(1);
    expect(out.review.map((c) => c.task.id)).toEqual(["gama"]);
    expect(filterBoard(cols, { ...f, query: "alfa" }).review).toHaveLength(0);
  });
});
