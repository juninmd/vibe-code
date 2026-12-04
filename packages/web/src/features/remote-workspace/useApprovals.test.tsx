import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ToolApproval } from "@vibe-code/shared";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../../api/client";
import { useApprovals } from "./useApprovals";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    api: { tasks: { approvals: vi.fn(), answerApproval: vi.fn() } },
  };
});

const approval = { id: "apr-1", taskId: "task-1" } as ToolApproval;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

describe("useApprovals answer errors", () => {
  it("keeps the error clear when the turn already moved on (404)", async () => {
    vi.mocked(api.tasks.answerApproval).mockRejectedValue(
      new ApiError(
        "Erro 404 em POST /tasks/task-1/approvals/apr-1",
        404,
        "/tasks/task-1/approvals/apr-1",
        "POST"
      )
    );
    const { result } = renderHook(() => useApprovals([]), { wrapper });
    await act(async () => {
      await result.current.answer(approval, "once");
    });
    expect(result.current.error).toBeNull();
  });

  it("surfaces the error for a real failure (500)", async () => {
    vi.mocked(api.tasks.answerApproval).mockRejectedValue(
      new ApiError(
        "Erro 500 em POST /tasks/task-1/approvals/apr-1",
        500,
        "/tasks/task-1/approvals/apr-1",
        "POST"
      )
    );
    const { result } = renderHook(() => useApprovals([]), { wrapper });
    await act(async () => {
      await result.current.answer(approval, "once");
    });
    expect(result.current.error).toBe("Erro 500 em POST /tasks/task-1/approvals/apr-1");
  });
});
