import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LiveSessionTerminal } from "./LiveSessionTerminal";
import { buildLiveLogLines } from "./liveLogStream";

describe("LiveSessionTerminal", () => {
  it("renders live badge, streamed lines, auto-scroll toggle, and copy action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    const lines = buildLiveLogLines([
      {
        runId: "r1",
        stream: "system",
        content: "Turn started",
        timestamp: "2026-11-28T12:00:00.000Z",
      },
      {
        runId: "r1",
        stream: "stdout",
        content: "Running: bun run lint",
        timestamp: "2026-11-28T12:00:01.000Z",
      },
      {
        runId: "r1",
        stream: "stderr",
        content: "warn: minor issue",
        timestamp: "2026-11-28T12:00:02.000Z",
      },
    ]);

    render(
      <LiveSessionTerminal
        lines={lines}
        working
        wsConnected
        projectName="vibe-code"
        branch="feat/live-stream"
      />
    );

    expect(screen.getByText("Executando")).toBeInTheDocument();
    expect(screen.getByText("Turn started")).toBeInTheDocument();
    expect(screen.getByText("Running: bun run lint")).toBeInTheDocument();
    expect(screen.getByText("warn: minor issue")).toBeInTheDocument();

    const followButton = screen.getByRole("button", { name: "Seguir saída" });
    expect(followButton).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(followButton);
    expect(followButton).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(screen.getByRole("button", { name: "Copiar saída" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("Running: bun run lint");
  });

  it("shows Concluído badge and polling indicator when disconnected", () => {
    render(
      <LiveSessionTerminal
        lines={[]}
        working={false}
        wsConnected={false}
        projectName="vibe-code"
        branch="main"
      />
    );

    expect(screen.getByText("Concluído")).toBeInTheDocument();
    expect(screen.getByText("Polling")).toBeInTheDocument();
    expect(screen.getByText("Nenhuma saída registrada nesta sessão ainda.")).toBeInTheDocument();
  });
});
