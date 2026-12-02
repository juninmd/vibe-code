import { fireEvent, render, screen } from "@testing-library/react";
import type { AgentQuestion, PendingQuestion } from "@vibe-code/shared";
import { describe, expect, it, vi } from "vitest";
import { answersFromDrafts, firstUnanswered, QuestionList } from "./QuestionCard";

const single: AgentQuestion = {
  question: "Qual banco?",
  header: "Banco",
  options: [
    { label: "SQLite", description: "local" },
    { label: "Postgres", description: "" },
  ],
};
const multi: AgentQuestion = { ...single, question: "Quais extras?", multiple: true };
const closed: AgentQuestion = { ...single, custom: false };

describe("answersFromDrafts", () => {
  it("is undefined until every question has an answer", () => {
    expect(
      answersFromDrafts(
        [single, multi],
        [
          { picked: ["SQLite"], text: "" },
          { picked: [], text: "" },
        ]
      )
    ).toBeUndefined();
  });

  it("takes one pick for a single choice and all picks plus text for a multiple choice", () => {
    expect(
      answersFromDrafts(
        [single, multi],
        [
          { picked: ["SQLite"], text: "" },
          { picked: ["SQLite", "Postgres"], text: "outro" },
        ]
      )
    ).toEqual([["SQLite"], ["SQLite", "Postgres", "outro"]]);
  });

  it("prefers typed text on a single choice and ignores it when the question is closed", () => {
    expect(answersFromDrafts([single], [{ picked: [], text: "  MySQL " }])).toEqual([["MySQL"]]);
    expect(answersFromDrafts([closed], [{ picked: [], text: "MySQL" }])).toBeUndefined();
  });
});

describe("QuestionList", () => {
  const pending = (questions: AgentQuestion[]): PendingQuestion => ({
    id: "q1",
    taskId: "t1",
    runId: "r1",
    questions,
    createdAt: "2026-11-29T00:00:00Z",
  });

  it("renders nothing without questions", () => {
    const { container } = render(
      <QuestionList questions={[]} answering={null} error={null} onAnswer={() => {}} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps Responder disabled until answered, then sends the pick", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionList
        questions={[pending([single])]}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />
    );
    const send = screen.getByRole("button", { name: /Responder/ });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/SQLite/));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ id: "q1" }), [["SQLite"]]);
  });

  it("sends a typed answer and lets the person skip", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionList
        questions={[pending([single])]}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />
    );
    fireEvent.change(screen.getByLabelText(/Outra resposta/), { target: { value: "MySQL" } });
    fireEvent.click(screen.getByRole("button", { name: /Responder/ }));
    expect(onAnswer).toHaveBeenLastCalledWith(expect.anything(), [["MySQL"]]);
    fireEvent.click(screen.getByRole("button", { name: "Pular" }));
    expect(onAnswer).toHaveBeenLastCalledWith(expect.anything(), "skip");
  });

  it("offers no free text on a closed question and locks the card while sending", () => {
    render(
      <QuestionList
        questions={[pending([closed])]}
        answering="q1"
        error="falhou"
        onAnswer={() => {}}
      />
    );
    expect(screen.queryByLabelText(/Outra resposta/)).toBeNull();
    expect(screen.getByRole("button", { name: "Pular" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("falhou");
  });
});

describe("number-key shortcuts", () => {
  const pending: PendingQuestion = {
    id: "q1",
    taskId: "t1",
    runId: "r1",
    questions: [single, multi],
    createdAt: "2026-11-29T00:00:00Z",
  };
  const render1 = (onAnswer = vi.fn()) =>
    render(
      <QuestionList questions={[pending]} answering={null} error={null} onAnswer={onAnswer} />
    );

  it("picks the option on the first unanswered question, then moves to the next", () => {
    render1();
    fireEvent.keyDown(window, { key: "2" });
    expect(screen.getAllByRole("radio")[1]).toBeChecked();
    fireEvent.keyDown(window, { key: "1" });
    expect(
      firstUnanswered(
        [single, multi],
        [
          { picked: ["Postgres"], text: "" },
          { picked: ["SQLite"], text: "" },
        ]
      )
    ).toBe(0);
  });

  it("ignores digits typed into a text field and out-of-range digits", () => {
    render1();
    const box = screen.getAllByRole("textbox")[0];
    fireEvent.keyDown(box, { key: "1" });
    fireEvent.keyDown(window, { key: "9" });
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
  });
});
