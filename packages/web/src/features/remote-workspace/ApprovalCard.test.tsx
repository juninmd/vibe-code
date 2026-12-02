import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolApproval } from "@vibe-code/shared";
import { describe, expect, it, vi } from "vitest";
import { ApprovalList } from "./ApprovalCard";

const approval: ToolApproval = {
  id: "apr-1",
  taskId: "task-1",
  runId: "run-1",
  permission: "bash",
  patterns: ["bun test"],
  diff: "--- a/a.ts\n+++ b/a.ts\n-old\n+new",
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("ApprovalList", () => {
  it("invokes onAnswer with the chosen decision and shows pending spinner before text while busy", async () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <ApprovalList approvals={[approval]} answering={null} error={null} onAnswer={onAnswer} />
    );

    const rejectBtn = screen.getByRole("button", { name: "Recusar" });
    await userEvent.click(rejectBtn);
    expect(onAnswer).toHaveBeenCalledWith(approval, "reject");

    rerender(
      <ApprovalList approvals={[approval]} answering="apr-1" error={null} onAnswer={onAnswer} />
    );
    const article = screen.getByRole("article");
    expect(article).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Permitir" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sempre nesta sessão" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recusar" })).toBeDisabled();
    // Spinner renders inside the clicked decision button before the text.
    const activeButton = screen.getByRole("button", { name: "Recusar" });
    expect(activeButton.firstElementChild).not.toBeNull();
  });

  it("renders error alert when approval submission fails", () => {
    render(
      <ApprovalList
        approvals={[approval]}
        answering={null}
        error="Falha ao enviar decisão."
        onAnswer={vi.fn()}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Falha ao enviar decisão.");
  });
});
