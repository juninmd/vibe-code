import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ReasoningBlock, reasoningPreviewLine } from "./ReasoningBlock";

describe("ReasoningBlock", () => {
  it("extracts the latest clean preview line", () => {
    expect(reasoningPreviewLine("Passo 1\n\n- Conferindo **tipos** em `chatView.ts`")).toBe(
      "Conferindo tipos em chatView.ts"
    );
  });

  it("stays collapsed while live with a single-line preview and expands into rendered markdown", async () => {
    render(
      <ReasoningBlock
        live
        text={"Analisando o erro.\n\nVou ajustar **WorkLog** e `workEntries.ts`."}
      />
    );
    const toggle = screen.getByRole("button", { name: /Pensando/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Vou ajustar WorkLog e workEntries.ts.")).toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("WorkLog").tagName).toBe("STRONG");
    expect(screen.getByText("workEntries.ts").tagName).toBe("CODE");

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("shows completed heading when not live", () => {
    render(<ReasoningBlock live={false} text="Planejamento concluído." />);
    expect(screen.getByText("Raciocínio")).toBeInTheDocument();
  });
});
