import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { PendingQuestion } from "@vibe-code/shared";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../../api/client";
import { useQuestions } from "./useQuestions";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    api: { tasks: { questions: vi.fn(), answerQuestion: vi.fn() } },
  };
});

const question = { id: "q-1", taskId: "task-1" } as PendingQuestion;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe("useQuestions answer errors", () => {
  it("keeps the error clear when the turn already moved on (404)", async () => {
    vi.mocked(api.tasks.answerQuestion).mockRejectedValue(
      new ApiError(
        "Erro 404 em POST /tasks/task-1/questions/q-1",
        404,
        "/tasks/task-1/questions/q-1",
        "POST"
      )
    );
    const { result } = renderHook(() => useQuestions([]), { wrapper });
    await act(async () => {
      await result.current.answer(question, "skip");
    });
    expect(result.current.error).toBeNull();
  });

  it("surfaces the error for a real failure (500)", async () => {
    vi.mocked(api.tasks.answerQuestion).mockRejectedValue(
      new ApiError(
        "Erro 500 em POST /tasks/task-1/questions/q-1",
        500,
        "/tasks/task-1/questions/q-1",
        "POST"
      )
    );
    const { result } = renderHook(() => useQuestions([]), { wrapper });
    await act(async () => {
      await result.current.answer(question, "skip");
    });
    expect(result.current.error).toBe("Erro 500 em POST /tasks/task-1/questions/q-1");
  });
});
