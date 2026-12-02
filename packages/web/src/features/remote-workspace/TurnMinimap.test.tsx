import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TurnMinimapEntry } from "./chatView";
import { TurnMinimap } from "./TurnMinimap";

const makeEntries = (count: number): TurnMinimapEntry[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `u-${index + 1}`,
    index,
    promptPreview: `Pedido ${index + 1}`,
    replyPreview: `Resposta ${index + 1}`,
  }));

describe("TurnMinimap", () => {
  it("stays hidden when a conversation has fewer than 3 user turns", () => {
    const { container } = render(
      <TurnMinimap entries={makeEntries(2)} activeIndex={1} onSelect={vi.fn()} />
    );
    expect(container.querySelector("[data-testid='turn-minimap']")).not.toBeInTheDocument();
  });

  it("renders ticks, hover preview, click jump, keyboard navigation, and prev/next buttons", async () => {
    const onSelect = vi.fn();
    const entries = makeEntries(4);
    render(<TurnMinimap entries={entries} activeIndex={1} onSelect={onSelect} />);

    // Hover reveals preview tooltip with prompt and reply snippets.
    await userEvent.hover(screen.getByRole("option", { name: /Ir para turno 3: Pedido 3/ }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Turno 3 de 4");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Pedido 3");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resposta 3");

    // Clicking a tick jumps to that turn.
    await userEvent.click(screen.getByRole("option", { name: /Ir para turno 3: Pedido 3/ }));
    expect(onSelect).toHaveBeenCalledWith(entries[2]);

    // Prev / Next buttons step from activeIndex (1).
    await userEvent.click(screen.getByRole("button", { name: "Turno anterior" }));
    expect(onSelect).toHaveBeenCalledWith(entries[0]);
    await userEvent.click(screen.getByRole("button", { name: "Próximo turno" }));
    expect(onSelect).toHaveBeenCalledWith(entries[2]);

    // Keyboard navigation on the listbox rail.
    const rail = screen.getByRole("listbox", { name: "Turnos da conversa" });
    fireEvent.focus(rail);
    fireEvent.keyDown(rail, { key: "End" });
    fireEvent.keyDown(rail, { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith(entries[3]);
  });

  it("responds to global rw:turn-prev and rw:turn-next custom events", () => {
    const onSelect = vi.fn();
    const entries = makeEntries(3);
    render(<TurnMinimap entries={entries} activeIndex={1} onSelect={onSelect} />);

    window.dispatchEvent(new CustomEvent("rw:turn-prev"));
    expect(onSelect).toHaveBeenLastCalledWith(entries[0]);

    window.dispatchEvent(new CustomEvent("rw:turn-next"));
    expect(onSelect).toHaveBeenLastCalledWith(entries[2]);
  });
});
