import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CollapsibleUserMessage } from "./CollapsibleUserMessage";

describe("CollapsibleUserMessage", () => {
  it("does not show fold controls for short prompts", () => {
    render(<CollapsibleUserMessage text="Corrija o botão de enviar." />);
    expect(screen.getByText("Corrija o botão de enviar.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mostrar/ })).not.toBeInTheDocument();
  });

  it("folds tall prompts and toggles between collapsed and full states", async () => {
    const longPrompt = Array.from({ length: 20 }, (_, i) => `Linha de log ${i + 1}`).join("\n");
    const { container } = render(<CollapsibleUserMessage text={longPrompt} />);

    const toggle = screen.getByRole("button", { name: "Mostrar mensagem completa" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector(".rw-user-body")).toHaveAttribute("data-collapsed", "true");

    await userEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Mostrar menos" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(container.querySelector(".rw-user-body")).toHaveAttribute("data-collapsed", "false");
  });

  it("auto-expands when forceExpand is enabled (e.g., during in-thread Find)", () => {
    const longPrompt = Array.from({ length: 20 }, (_, i) => `Linha ${i + 1}`).join("\n");
    const { container } = render(<CollapsibleUserMessage text={longPrompt} forceExpand />);
    expect(container.querySelector(".rw-user-body")).toHaveAttribute("data-collapsed", "false");
    expect(screen.queryByRole("button", { name: /Mostrar/ })).not.toBeInTheDocument();
  });
});
