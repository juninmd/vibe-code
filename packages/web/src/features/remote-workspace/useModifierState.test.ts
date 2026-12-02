import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { modifierStateAfterEvent, useModifierState } from "./useModifierState";

function Probe({ ignoreEditable = true }: { ignoreEditable?: boolean }) {
  const mods = useModifierState(ignoreEditable);
  return createElement(
    "div",
    null,
    createElement("output", { "data-testid": "alt" }, mods.altKey ? "on" : "off"),
    createElement("input", { "aria-label": "campo" })
  );
}

describe("useModifierState", () => {
  it("tracks Alt press/release and resets on window blur", () => {
    render(createElement(Probe));
    expect(screen.getByTestId("alt")).toHaveTextContent("off");

    fireEvent.keyDown(window, { key: "Alt", altKey: true });
    expect(screen.getByTestId("alt")).toHaveTextContent("on");

    fireEvent.blur(window);
    expect(screen.getByTestId("alt")).toHaveTextContent("off");

    fireEvent.keyDown(window, { key: "Alt", altKey: true });
    expect(screen.getByTestId("alt")).toHaveTextContent("on");

    fireEvent.keyUp(window, { key: "Alt", altKey: false });
    expect(screen.getByTestId("alt")).toHaveTextContent("off");
  });

  it("clears modifiers while typing inside an editable field when ignoreEditable is true", () => {
    render(createElement(Probe, { ignoreEditable: true }));
    const input = screen.getByLabelText("campo");
    fireEvent.keyDown(window, { key: "Alt", altKey: true });
    expect(screen.getByTestId("alt")).toHaveTextContent("on");

    fireEvent.focusIn(input);
    expect(screen.getByTestId("alt")).toHaveTextContent("off");

    fireEvent.keyDown(input, { key: "Alt", altKey: true });
    expect(screen.getByTestId("alt")).toHaveTextContent("off");
  });

  it("drops stale modifier flags when a subsequent non-modifier event reports them false", () => {
    const held = modifierStateAfterEvent(
      { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false },
      {
        type: "keydown",
        key: "Meta",
        altKey: false,
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
      }
    );
    expect(held.metaKey).toBe(true);

    const cleared = modifierStateAfterEvent(held, {
      type: "keydown",
      key: "a",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    expect(cleared.metaKey).toBe(false);
  });
});
