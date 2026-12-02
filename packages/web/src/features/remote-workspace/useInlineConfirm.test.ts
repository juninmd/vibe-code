import { act, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useInlineConfirm } from "./useInlineConfirm";

function Harness({
  scopeKey = "scope-1",
  onConfirm,
  timeoutMs = 3000,
}: {
  scopeKey?: string;
  onConfirm: () => void;
  timeoutMs?: number;
}) {
  const { isArmed, confirmProps } = useInlineConfirm(scopeKey, timeoutMs);
  const armed = isArmed("delete");
  return createElement(
    "div",
    null,
    createElement(
      "button",
      { type: "button", ...confirmProps("delete", onConfirm) },
      armed ? "Confirmar apagar" : "Apagar"
    ),
    createElement("button", { type: "button" }, "Fora")
  );
}

describe("useInlineConfirm", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("requires a second click to confirm", () => {
    const onConfirm = vi.fn();
    render(createElement(Harness, { onConfirm }));
    const btn = screen.getByRole("button", { name: "Apagar" });
    fireEvent.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Confirmar apagar" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirmar apagar" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();
  });

  it("auto-disarms after timeout, on Escape, outside pointerdown, blur, and scope change", () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    const { rerender } = render(createElement(Harness, { onConfirm, timeoutMs: 3000 }));

    // Timeout
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(screen.getByRole("button", { name: "Confirmar apagar" })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();

    // Escape
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();

    // Outside pointerdown
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Fora" }));
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();

    // Window blur
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    fireEvent.blur(window);
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();

    // Scope change
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    rerender(createElement(Harness, { scopeKey: "scope-2", onConfirm, timeoutMs: 3000 }));
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
