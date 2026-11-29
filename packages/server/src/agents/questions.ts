import type { AgentQuestion, PendingQuestion, QuestionAnswers } from "@vibe-code/shared";

export interface QuestionAsk {
  id: string;
  questions: AgentQuestion[];
}

export type QuestionNotice =
  | { kind: "requested"; question: PendingQuestion }
  | { kind: "resolved"; question: PendingQuestion; answered: boolean };

export type AnswerOutcome = "ok" | "unknown" | "invalid";

/** After this long unanswered, a question is skipped and the agent carries on. */
export const QUESTION_MAX_WAIT_MS = 30 * 60_000;

interface PendingEntry {
  question: PendingQuestion;
  resolve: (answers: QuestionAnswers | null) => void;
  promise: Promise<QuestionAnswers | null>;
  timer?: ReturnType<typeof setTimeout>;
}

const ANSWER_LIMIT = 2_000;
const CHOICE_LIMIT = 20;

/** Why `answers` do not fit `questions`, or undefined when they do. */
export function answerProblem(
  questions: readonly AgentQuestion[],
  answers: QuestionAnswers
): string | undefined {
  if (answers.length !== questions.length) return "one answer per question is required";
  for (const [index, question] of questions.entries()) {
    const chosen = answers[index];
    if (!chosen.length || chosen.length > CHOICE_LIMIT)
      return `question ${index + 1} needs an answer`;
    if (!question.multiple && chosen.length > 1) return `question ${index + 1} takes one answer`;
    if (chosen.some((text) => !text.trim() || text.length > ANSWER_LIMIT))
      return `question ${index + 1} has an empty or too long answer`;
    // Without free text, only the offered labels are valid.
    if (question.custom === false) {
      const labels = new Set(question.options.map((option) => option.label));
      if (chosen.some((text) => !labels.has(text))) return `question ${index + 1} needs an option`;
    }
  }
  return undefined;
}

/**
 * Holds agent questions waiting for the operator. Mirrors the approval broker: one entry per
 * OpenCode question request, resolved by an answer, a skip, or the end of the run.
 */
export class QuestionBroker {
  private pending = new Map<string, PendingEntry>();

  constructor(
    private readonly notify: (notice: QuestionNotice) => void,
    /** Nobody answering must not hold a worktree and a run slot for hours. */
    private readonly maxWaitMs = QUESTION_MAX_WAIT_MS
  ) {}

  /** Resolves with the answers, or null when the operator skipped or the run ended. */
  request(taskId: string, runId: string, ask: QuestionAsk): Promise<QuestionAnswers | null> {
    const question: PendingQuestion = {
      id: ask.id,
      taskId,
      runId,
      questions: ask.questions,
      createdAt: new Date().toISOString(),
    };
    // A replayed ask for the same request shares the answer instead of orphaning the first.
    const existing = this.pending.get(ask.id);
    if (existing) return existing.promise;
    let entry: PendingEntry | undefined;
    const promise = new Promise<QuestionAnswers | null>((resolve) => {
      entry = { question, resolve, promise: undefined as never };
    });
    if (!entry) return promise;
    entry.promise = promise;
    const open = entry;
    open.timer = setTimeout(() => {
      if (this.pending.get(ask.id) === open) this.settle(ask.id, open, null);
    }, this.maxWaitMs);
    open.timer.unref?.();
    this.pending.set(ask.id, open);
    this.notify({ kind: "requested", question });
    return promise;
  }

  answer(taskId: string, questionId: string, answers: QuestionAnswers): AnswerOutcome {
    const entry = this.pending.get(questionId);
    if (!entry || entry.question.taskId !== taskId) return "unknown";
    if (answerProblem(entry.question.questions, answers)) return "invalid";
    this.settle(questionId, entry, answers);
    return "ok";
  }

  skip(taskId: string, questionId: string): boolean {
    const entry = this.pending.get(questionId);
    if (!entry || entry.question.taskId !== taskId) return false;
    this.settle(questionId, entry, null);
    return true;
  }

  listByTask(taskId: string): PendingQuestion[] {
    return [...this.pending.values()]
      .map((entry) => entry.question)
      .filter((question) => question.taskId === taskId);
  }

  hasPending(runId: string): boolean {
    for (const entry of this.pending.values()) if (entry.question.runId === runId) return true;
    return false;
  }

  /** A stopped or finished run drops whatever it was still asking. */
  cancelRun(runId: string): void {
    for (const [id, entry] of this.pending) {
      if (entry.question.runId === runId) this.settle(id, entry, null);
    }
  }

  private settle(id: string, entry: PendingEntry, answers: QuestionAnswers | null): void {
    this.pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    entry.resolve(answers);
    this.notify({ kind: "resolved", question: entry.question, answered: answers !== null });
  }
}
