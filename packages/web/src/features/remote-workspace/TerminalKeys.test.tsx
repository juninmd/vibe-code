import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TERMINAL_KEYS, TerminalKeys } from "./TerminalKeys";

describe("TerminalKeys", () => {
  it("sends the exact terminal bytes for each key", () => {
    const onSend = vi.fn();
    render(<TerminalKeys taskId="t1" onSend={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: "Shift+Tab" }));
    fireEvent.click(screen.getByRole("button", { name: "Ctrl+C" }));
    expect(onSend).toHaveBeenNthCalledWith(1, {
      type: "terminal_input",
      taskId: "t1",
      input: "\x1b[Z",
    });
    expect(onSend).toHaveBeenNthCalledWith(2, {
      type: "terminal_input",
      taskId: "t1",
      input: "\x03",
    });
    expect(TERMINAL_KEYS).toHaveLength(9);
  });
});
