import type { AgentRun, PrStatus, TaskWithRun } from "@vibe-code/shared";
import { describe, expect, it } from "vitest";
import { boardCard, elapsed, groupBoard, prNumber } from "./board";

const task = (over: Partial<TaskWithRun> = {}) =>
  ({
    id: "t",
    status: "review",
    tags: [],
    prUrl: null,
    pendingApproval: false,
    updatedAt: "2026-11-29T00:00:00Z",
    ...over,
  }) as TaskWithRun;

const pr = (over: Partial<PrStatus> = {}): PrStatus => ({
  number: 7,
  state: "open",
  draft: false,
  mergeable: true,
  reviewDecision: null,
  comments: 0,
  people: [],
  checks: { total: 54, passed: 54, failed: 0, pending: 0 },
  ...over,
});

const where = (t: TaskWithRun, p: PrStatus | null = null) => {
  const card = boardCard(t, p);
  return card && [card.column, card.activity.text];
};

describe("boardCard", () => {
  it("puts a running session in Em execução with its run phase as the live line", () => {
    const run = { currentStatus: "validating" } as AgentRun;
    expect(where(task({ status: "in_progress", latestRun: run }))).toEqual([
      "working",
      "Validando",
    ]);
  });

  it("sends anything the operator must act on to Precisa de você", () => {
    expect(where(task({ status: "failed" }))?.[0]).toBe("needs_you");
    expect(where(task({ status: "blocked" }))?.[0]).toBe("needs_you");
    expect(where(task({ status: "review", pendingApproval: true }))).toEqual([
      "needs_you",
      "Aprovação pendente",
    ]);
    expect(
      where(task({ prUrl: "u" }), pr({ checks: { total: 3, passed: 2, failed: 1, pending: 0 } }))
    ).toEqual(["needs_you", "CI falhando"]);
    expect(where(task({ prUrl: "u" }), pr({ reviewDecision: "changes_requested" }))?.[0]).toBe(
      "needs_you"
    );
    expect(where(task({ prUrl: "u" }), pr({ mergeable: false }))).toEqual([
      "needs_you",
      "Conflito de merge",
    ]);
    expect(where(task({ tags: ["remote-session"] }))).toEqual([
      "needs_you",
      "Aguardando sua mensagem",
    ]);
  });

  it("keeps a PR in review while CI runs, and only green open PRs are ready to merge", () => {
    const running = pr({ checks: { total: 54, passed: 39, failed: 0, pending: 15 } });
    expect(where(task({ prUrl: "u" }), running)).toEqual(["review", "39/54 passaram"]);
    expect(where(task({ prUrl: "u" }), pr({ draft: true }))?.[0]).toBe("review");
    expect(where(task({ prUrl: "u" }), pr())).toEqual(["ready", "54/54 passaram"]);
    expect(where(task({ prUrl: "u" }), pr({ reviewDecision: "approved" }))).toEqual([
      "ready",
      "Aprovado",
    ]);
  });

  it("falls back to Em revisão when the PR status is unknown (GitLab, no token)", () => {
    expect(where(task({ prUrl: "https://gitlab.com/a/b/-/merge_requests/3" }))).toEqual([
      "review",
      "Aguardando revisão",
    ]);
  });

  it("drops done, archived and merged sessions from the board", () => {
    expect(boardCard(task({ status: "done" }))).toBeNull();
    expect(boardCard(task({ status: "archived" }))).toBeNull();
    expect(boardCard(task({ prUrl: "u" }), pr({ state: "merged" }))).toBeNull();
  });
});

describe("groupBoard", () => {
  it("orders each column by most recent change", () => {
    const columns = groupBoard([
      task({ id: "old", status: "failed", updatedAt: "2026-11-28T00:00:00Z" }),
      task({ id: "new", status: "failed", updatedAt: "2026-11-29T00:00:00Z" }),
    ]);
    expect(columns.needs_you.map((c) => c.task.id)).toEqual(["new", "old"]);
  });
});

describe("elapsed / prNumber", () => {
  it("formats elapsed time compactly and survives bad dates", () => {
    const now = Date.parse("2026-11-29T02:00:00Z");
    expect(elapsed("2026-11-29T01:46:00Z", now)).toBe("14 min");
    expect(elapsed("2026-11-28T23:00:00Z", now)).toBe("3 h");
    expect(elapsed("2026-11-26T02:00:00Z", now)).toBe("3 d");
    expect(elapsed("nope", now)).toBe("");
  });
  it("reads GitHub and GitLab PR numbers", () => {
    expect(prNumber("https://github.com/a/b/pull/324")).toBe(324);
    expect(prNumber("https://gitlab.com/a/b/-/merge_requests/9")).toBe(9);
    expect(prNumber(null)).toBeNull();
  });
});
