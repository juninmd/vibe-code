import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageQueue } from "./MessageQueue";

const queue = [
  { id: "1", text: "primeira" },
  { id: "2", text: "segunda" },
];
const setup = (working: boolean) => {
  const onChange = vi.fn();
  const onEdit = vi.fn();
  const onSendNow = vi.fn();
  render(
    <MessageQueue
      queue={queue}
      working={working}
      onChange={onChange}
      onEdit={onEdit}
      onSendNow={onSendNow}
    />
  );
  return { onChange, onEdit, onSendNow };
};

describe("MessageQueue", () => {
  it("renders nothing when empty", () => {
    const { container } = render(
      <MessageQueue queue={[]} working onChange={vi.fn()} onEdit={vi.fn()} onSendNow={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });
  it("offers stop-and-send only while the agent works", () => {
    setup(false);
    expect(screen.queryByRole("button", { name: "Parar e enviar" })).not.toBeInTheDocument();
  });
  it("moves the first card to the front and stops the turn", () => {
    const { onChange, onSendNow } = setup(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Parar e enviar" })[1]);
    expect(onSendNow).toHaveBeenCalledWith("2");
    expect(onChange.mock.calls[0][0](queue).map((m: { id: string }) => m.id)).toEqual(["2", "1"]);
  });
  it("edits and disables moves at the edges", () => {
    const { onEdit } = setup(true);
    expect(screen.getAllByRole("button", { name: "Subir na fila" })[0]).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Descer na fila" })[1]).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);
    expect(onEdit).toHaveBeenCalledWith(queue[0]);
  });
});
