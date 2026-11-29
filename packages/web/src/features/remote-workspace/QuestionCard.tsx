import type { AgentQuestion, PendingQuestion, QuestionAnswers } from "@vibe-code/shared";
import { useState } from "react";
import { Icon } from "./Icon";

/** What the person picked or typed for one question. */
export interface Draft {
  picked: string[];
  text: string;
}

export const emptyDrafts = (questions: readonly AgentQuestion[]): Draft[] =>
  questions.map(() => ({ picked: [], text: "" }));

/** The answers to send, or undefined while any question is still unanswered. */
export function answersFromDrafts(
  questions: readonly AgentQuestion[],
  drafts: readonly Draft[]
): QuestionAnswers | undefined {
  const answers: QuestionAnswers = [];
  for (const [index, question] of questions.entries()) {
    const draft = drafts[index];
    const typed = question.custom === false ? "" : (draft?.text.trim() ?? "");
    const chosen = [...(draft?.picked ?? []), ...(typed ? [typed] : [])];
    // A single-choice question takes the typed text over a pick, as the last thing entered.
    const final = question.multiple ? chosen : typed ? [typed] : chosen.slice(0, 1);
    if (!final.length) return undefined;
    answers.push(final);
  }
  return answers;
}

export function QuestionList({
  questions,
  answering,
  error,
  onAnswer,
}: {
  questions: PendingQuestion[];
  answering: string | null;
  error: string | null;
  onAnswer: (question: PendingQuestion, reply: QuestionAnswers | "skip") => void;
}) {
  if (!questions.length) return null;
  return (
    <section className="rw-approvals" aria-label="Perguntas do agente" aria-live="polite">
      {questions.map((question) => (
        <QuestionCard
          key={question.id}
          question={question}
          busy={answering === question.id}
          onAnswer={(reply) => onAnswer(question, reply)}
        />
      ))}
      {error && (
        <p role="alert" className="rw-approval-error">
          {error}
        </p>
      )}
    </section>
  );
}

function QuestionCard({
  question,
  busy,
  onAnswer,
}: {
  question: PendingQuestion;
  busy: boolean;
  onAnswer: (reply: QuestionAnswers | "skip") => void;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => emptyDrafts(question.questions));
  const answers = answersFromDrafts(question.questions, drafts);
  const update = (index: number, change: Partial<Draft>) =>
    setDrafts((current) =>
      current.map((draft, at) => (at === index ? { ...draft, ...change } : draft))
    );
  const headingId = `rw-question-${question.id}`;
  return (
    <article className="rw-approval rw-question" aria-labelledby={headingId}>
      <header>
        <span className="rw-approval-icon" aria-hidden="true">
          <Icon name="chat" size={14} />
        </span>
        <div>
          <h3 id={headingId}>O agente tem uma pergunta</h3>
          <p>A resposta destrava o turno.</p>
        </div>
      </header>
      {question.questions.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: answers are positional and the agent may repeat a question.
        <fieldset key={`${index}:${item.question}`} className="rw-question-item" disabled={busy}>
          <legend>
            {item.header && <strong>{item.header}</strong>} {item.question}
          </legend>
          {item.options.map((option) => {
            const checked = drafts[index]?.picked.includes(option.label) ?? false;
            const toggle = () =>
              update(index, {
                picked: item.multiple
                  ? checked
                    ? drafts[index].picked.filter((label) => label !== option.label)
                    : [...drafts[index].picked, option.label]
                  : [option.label],
                // Choosing an option replaces a typed answer on a single-choice question.
                ...(item.multiple ? {} : { text: "" }),
              });
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the agent may repeat a label across questions.
              <label key={`${index}:${option.label}`} className="rw-question-option">
                <input
                  type={item.multiple ? "checkbox" : "radio"}
                  name={`${question.id}-${index}`}
                  checked={checked}
                  onChange={toggle}
                />
                <span>
                  {option.label}
                  {option.description && <small>{option.description}</small>}
                </span>
              </label>
            );
          })}
          {item.custom !== false && (
            <input
              type="text"
              className="rw-question-text"
              aria-label={`Outra resposta: ${item.question}`}
              placeholder="Outra resposta"
              maxLength={2000}
              value={drafts[index]?.text ?? ""}
              onChange={(event) =>
                update(index, {
                  text: event.target.value,
                  ...(item.multiple ? {} : { picked: [] }),
                })
              }
            />
          )}
        </fieldset>
      ))}
      <div className="rw-approval-actions">
        <button
          type="button"
          className="rw-approval-allow"
          disabled={busy || !answers}
          onClick={() => answers && onAnswer(answers)}
        >
          <Icon name="check" size={13} /> Responder
        </button>
        <button
          type="button"
          className="rw-approval-reject"
          disabled={busy}
          onClick={() => onAnswer("skip")}
        >
          Pular
        </button>
      </div>
    </article>
  );
}
