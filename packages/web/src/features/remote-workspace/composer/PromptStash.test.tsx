import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PromptStashControls, PromptStashDrawer } from "./PromptStash";
import type { StashedPrompt } from "./promptStashStore";

const entries: StashedPrompt[] = [
  { id: "s1", text: "Refatorar o parser de eventos", createdAt: "2026-06-01T10:00:00Z" },
  { id: "s2", text: "Adicionar teste de regressão", createdAt: "2026-06-01T09:50:00Z" },
];

afterEach(() => {
  cleanup();
});

describe("PromptStashControls", () => {
  it("disables stash save when draft is empty and shows badge when entries exist", () => {
    const onStash = vi.fn();
    const onToggle = vi.fn();
    const { rerender } = render(
      <PromptStashControls
        count={0}
        open={false}
        canStash={false}
        onStash={onStash}
        onToggle={onToggle}
      />
    );
    expect(screen.getByRole("button", { name: "Guardar rascunho no stash" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Abrir stash/ })).toBeNull();

    rerender(
      <PromptStashControls count={2} open={false} canStash onStash={onStash} onToggle={onToggle} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar rascunho no stash" }));
    expect(onStash).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Abrir stash de prompts (2)" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe("PromptStashDrawer", () => {
  it("renders empty state when nothing is stashed", () => {
    render(
      <PromptStashDrawer entries={[]} onRestore={vi.fn()} onDelete={vi.fn()} onClose={vi.fn()} />
    );
    expect(screen.getByText(/Nenhum rascunho guardado ainda/)).toBeInTheDocument();
  });

  it("supports keyboard navigation, Enter restore, delete, and Escape close", () => {
    const onRestore = vi.fn();
    const onDelete = vi.fn();
    const onClose = vi.fn();
    render(
      <PromptStashDrawer
        entries={entries}
        onRestore={onRestore}
        onDelete={onDelete}
        onClose={onClose}
      />
    );
    const drawer = screen.getByRole("region", { name: "Stash de prompts" });
    fireEvent.keyDown(drawer, { key: "ArrowDown" });
    fireEvent.keyDown(drawer, { key: "Enter" });
    expect(onRestore).toHaveBeenCalledWith(entries[1]);

    fireEvent.click(screen.getByRole("button", { name: /Apagar do stash: Refatorar/ }));
    expect(onDelete).toHaveBeenCalledWith(entries[0]);

    fireEvent.keyDown(drawer, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
