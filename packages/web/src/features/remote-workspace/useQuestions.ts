import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { PendingQuestion, QuestionAnswers } from "@vibe-code/shared";
import { useState } from "react";
import { ApiError, api } from "../../api/client";
import type { Session } from "./model";

const NONE: PendingQuestion[] = [];

/** Polls the questions agents of running conversations are waiting on (at most a few). */
export function useQuestions(sessions: Session[]) {
  const client = useQueryClient();
  const watched = sessions.filter((s) => s.conversational && s.status === "working");
  const results = useQueries({
    queries: watched.map((session) => ({
      queryKey: ["agent-questions", session.id],
      queryFn: () => api.tasks.questions(session.id),
      refetchInterval: 1_500,
      retry: false,
    })),
  });
  const byTask = new Map<string, PendingQuestion[]>();
  watched.forEach((session, index) => {
    const pending = results[index]?.data;
    if (pending?.length) byTask.set(session.id, pending);
  });
  const [answering, setAnswering] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (question: PendingQuestion, reply: QuestionAnswers | "skip") => {
    setAnswering(question.id);
    setError(null);
    try {
      await api.tasks.answerQuestion(question.taskId, question.id, reply);
    } catch (cause) {
      // A 404 means the turn already moved on; the refetch below clears the card.
      if (cause instanceof ApiError && cause.status === 404) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAnswering(null);
      await client.invalidateQueries({ queryKey: ["agent-questions", question.taskId] });
    }
  };

  return {
    of: (taskId: string | undefined) => (taskId ? (byTask.get(taskId) ?? NONE) : NONE),
    awaiting: new Set(byTask.keys()) as ReadonlySet<string>,
    answer,
    answering,
    error,
  };
}
