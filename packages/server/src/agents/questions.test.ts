import { describe, expect, it } from "bun:test";
import type { AgentQuestion } from "@vibe-code/shared";
import { answerProblem, QuestionBroker, type QuestionNotice } from "./questions";

const pick: AgentQuestion = {
  question: "Qual?",
  header: "Q",
  options: [
    { label: "A", description: "" },
    { label: "B", description: "" },
  ],
  custom: false,
};
const multi: AgentQuestion = { ...pick, multiple: true, custom: undefined };

describe("answerProblem", () => {
  it("wants one non-empty answer per question", () => {
    expect(answerProblem([pick], [["A"]])).toBeUndefined();
    expect(answerProblem([pick], [])).toBeDefined();
    expect(answerProblem([pick], [[]])).toBeDefined();
    expect(answerProblem([pick], [["  "]])).toBeDefined();
    expect(answerProblem([pick], [["A".repeat(2_001)]])).toBeDefined();
  });

  it("takes several answers only when the question allows it", () => {
    expect(answerProblem([pick], [["A", "B"]])).toBeDefined();
    expect(answerProblem([multi], [["A", "B"]])).toBeUndefined();
  });

  it("accepts free text unless the question closes it", () => {
    expect(answerProblem([pick], [["Outro"]])).toBeDefined();
    expect(answerProblem([{ ...pick, custom: undefined }], [["Outro"]])).toBeUndefined();
  });
});

describe("QuestionBroker", () => {
  function broker() {
    const notices: QuestionNotice[] = [];
    return { notices, broker: new QuestionBroker((notice) => notices.push(notice)) };
  }

  it("notifies when a question is asked and when it is answered", async () => {
    const { notices, broker: b } = broker();
    const pending = b.request("t1", "r1", { id: "q1", questions: [pick] });
    expect(notices[0]).toMatchObject({ kind: "requested", question: { id: "q1", taskId: "t1" } });
    expect(b.hasPending("r1")).toBe(true);
    expect(b.answer("t1", "q1", [["B"]])).toBe("ok");
    expect(await pending).toEqual([["B"]]);
    expect(notices[1]).toMatchObject({ kind: "resolved", answered: true });
    expect(b.hasPending("r1")).toBe(false);
  });

  it("leaves the question open after an invalid answer", async () => {
    const { broker: b } = broker();
    void b.request("t1", "r1", { id: "q1", questions: [pick] });
    expect(b.answer("t1", "q1", [["Z"]])).toBe("invalid");
    expect(b.listByTask("t1")).toHaveLength(1);
  });

  it("does not let another task answer", () => {
    const { broker: b } = broker();
    void b.request("t1", "r1", { id: "q1", questions: [pick] });
    expect(b.answer("t2", "q1", [["A"]])).toBe("unknown");
    expect(b.skip("t2", "q1")).toBe(false);
  });

  it("drops what a finished run was still asking, as not answered", async () => {
    const { notices, broker: b } = broker();
    const pending = b.request("t1", "r1", { id: "q1", questions: [pick] });
    void b.request("t1", "r2", { id: "q2", questions: [pick] });
    b.cancelRun("r1");
    expect(await pending).toBeNull();
    expect(notices.at(-1)).toMatchObject({ kind: "resolved", answered: false });
    expect(b.listByTask("t1").map((q) => q.id)).toEqual(["q2"]);
  });

  it("shares one answer when the same ask is replayed", async () => {
    const { notices, broker: b } = broker();
    const first = b.request("t1", "r1", { id: "q1", questions: [pick] });
    const second = b.request("t1", "r1", { id: "q1", questions: [pick] });
    expect(second).toBe(first);
    expect(notices).toHaveLength(1);
    b.answer("t1", "q1", [["A"]]);
    expect(await second).toEqual([["A"]]);
  });

  it("skips a question nobody answered in time", async () => {
    const notices: QuestionNotice[] = [];
    const b = new QuestionBroker((notice) => notices.push(notice), 10);
    const pending = b.request("t1", "r1", { id: "q1", questions: [pick] });
    expect(await pending).toBeNull();
    expect(b.hasPending("r1")).toBe(false);
    expect(notices.at(-1)).toMatchObject({ kind: "resolved", answered: false });
  });
});
