import { describe, expect, it } from "vitest";
import { agentState, byAttention, groupOfState, needsYou } from "./agentStatus";
import type { Session } from "./model";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const mk = (id: string, over: Partial<Session> = {}): Session =>
  ({
    id,
    projectId: "p",
    title: id,
    status: "waiting",
    updatedAt: "2026-12-01T11:00:00Z",
    ...over,
  }) as Session;
const withState = (session: Session, signals = {}) => ({
  session,
  state: agentState(session, signals, NOW),
});

describe("agentState", () => {
  it("puts questions and approvals ahead of every run state", () => {
    const s = mk("a", { status: "working" });
    expect(agentState(s, { questions: new Set(["a"]) }, NOW)).toBe("waiting");
    expect(agentState(s, { approvals: new Set(["a"]) }, NOW)).toBe("permission");
  });
  it("keeps failure and blocked apart, and old finished sessions idle", () => {
    expect(agentState(mk("a", { status: "failed", blocked: true }), {}, NOW)).toBe("blocked");
    expect(agentState(mk("a", { status: "failed" }), {}, NOW)).toBe("failed");
    expect(agentState(mk("a", { updatedAt: "2026-11-29T00:00:00Z" }), {}, NOW)).toBe("idle");
    expect(agentState(mk("a", { status: "review" }), {}, NOW)).toBe("ready");
  });
});

describe("attention order", () => {
  it("does not count failures as needing the operator", () => {
    expect(needsYou("failed")).toBe(false);
    expect(needsYou("unconfirmed")).toBe(false);
    expect(needsYou("permission")).toBe(true);
    expect(groupOfState("failed")).toBe("result");
  });
  it("lists waiting before working, then the newest first", () => {
    const list = [
      withState(mk("w1", { status: "working", updatedAt: "2026-12-01T10:00:00Z" })),
      withState(mk("w2", { status: "working", updatedAt: "2026-12-01T11:30:00Z" })),
      withState(mk("q"), { questions: new Set(["q"]) }),
    ].sort(byAttention);
    expect(list.map((x) => x.session.id)).toEqual(["q", "w2", "w1"]);
  });
});

describe("creation signals", () => {
  it("shows creating while the worktree prepares and failed with its error after", () => {
    const s = mk("n", { status: "waiting" });
    expect(agentState(s, { creating: new Set(["n"]) }, NOW)).toBe("creating");
    expect(agentState(s, { launchErrors: new Map([["n", "ENOSPC"]]) }, NOW)).toBe("failed");
  });
});
