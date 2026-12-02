import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatMarkdown } from "./ChatMarkdown";

describe("ChatMarkdown", () => {
  it("renders fence titles, line counts, and diff line tinting", () => {
    const md = [
      "```diff:src/auth.ts",
      "@@ -1,2 +1,2 @@",
      "-const ok = false;",
      "+const ok = true;",
      " export default ok;",
      "```",
    ].join("\n");
    const { container } = render(<ChatMarkdown text={md} />);
    expect(screen.getByText("src/auth.ts")).toBeInTheDocument();
    expect(screen.getByText("diff")).toBeInTheDocument();
    expect(screen.getByText("4 linhas")).toBeInTheDocument();
    expect(container.querySelector(".rw-code-diff-hunk")?.textContent).toContain("@@ -1,2 +1,2 @@");
    expect(container.querySelector(".rw-code-diff-del")?.textContent).toContain(
      "-const ok = false;"
    );
    expect(container.querySelector(".rw-code-diff-add")?.textContent).toContain(
      "+const ok = true;"
    );
  });

  it("folds code blocks longer than 40 lines, toggles open/closed, and copies the full snippet", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const lines = Array.from({ length: 45 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    const rawCode = lines.join("\n");
    render(<ChatMarkdown text={`\`\`\`ts\n${rawCode}\n\`\`\``} />);

    const toggle = screen.getByRole("button", { name: "Mostrar tudo (45 linhas)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/const line45/)).not.toBeInTheDocument();

    // Copying while folded still copies all 45 lines.
    await userEvent.click(screen.getByRole("button", { name: "Copiar código" }));
    expect(writeText).toHaveBeenCalledWith(rawCode);

    await userEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Recolher" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(screen.getByText(/const line45/)).toBeInTheDocument();
  });

  it("copies tables in TSV, Markdown, and CSV formats", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const md = "| Campo | Valor |\n| --- | --- |\n| nome | Ana, Silva |";
    render(<ChatMarkdown text={md} />);

    await userEvent.click(screen.getByRole("button", { name: "Copiar tabela" }));
    expect(writeText).toHaveBeenLastCalledWith("Campo\tValor\nnome\tAna, Silva");

    await userEvent.click(screen.getByRole("button", { name: "Markdown" }));
    await userEvent.click(screen.getByRole("button", { name: /Copiar tabela|Copiado/ }));
    expect(writeText).toHaveBeenLastCalledWith(
      "| Campo | Valor |\n| --- | --- |\n| nome | Ana, Silva |"
    );

    await userEvent.click(screen.getByRole("button", { name: "CSV" }));
    await userEvent.click(screen.getByRole("button", { name: /Copiar tabela|Copiado/ }));
    expect(writeText).toHaveBeenLastCalledWith('Campo,Valor\nnome,"Ana, Silva"');
  });

  it("renders streaming markdown across split memoized blocks", () => {
    const { container } = render(
      <ChatMarkdown text={"Primeiro bloco.\n\nSegundo **bloco**."} streaming />
    );
    expect(container.querySelector(".rw-message-text.is-streaming")).toBeInTheDocument();
    expect(screen.getByText("Primeiro bloco.")).toBeInTheDocument();
    expect(screen.getByText("bloco").tagName).toBe("STRONG");
  });
});
