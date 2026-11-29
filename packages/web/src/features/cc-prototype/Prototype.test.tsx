import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import Prototype, { screenFromHash } from "./Prototype";

afterEach(() => {
  window.location.hash = "";
});

describe("design prototype", () => {
  it("falls back to login for unknown hashes so a bad link never shows a blank page", () => {
    expect(screenFromHash("#nope")).toBe("login");
    expect(screenFromHash("#chat&split")).toBe("chat");
  });

  it("walks login → new session → conversation without touching the API", () => {
    render(<Prototype />);
    fireEvent.click(screen.getByRole("button", { name: "Continuar com GitHub" }));
    expect(screen.getByRole("heading", { name: "O que vamos construir?" })).toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Mensagem" });
    fireEvent.change(input, { target: { value: "corrige o login" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(screen.getByRole("log", { name: "Conversa" })).toBeInTheDocument();
  });

  it("filters the repository picker and keeps the chosen value", () => {
    window.location.hash = "#new";
    render(<Prototype />);
    fireEvent.click(screen.getByRole("button", { name: /^Repositório:/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Pesquisar repositório" }), {
      target: { value: "charts" },
    });
    const list = screen.getByRole("list", { name: "Repositório" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: "juninmd/app-charts" }));
    expect(
      screen.getByRole("button", { name: "Repositório: juninmd/app-charts" })
    ).toBeInTheDocument();
  });

  it.each([
    ["Quadro", "Quadro"],
    ["Terminais", "Terminais"],
    ["Skills", "Skills"],
    ["Provedores", "Provedores"],
    ["MCP", "MCP"],
    ["Configurações", "Configurações"],
    ["Projetos", "Projetos"],
    ["Todas as sessões", "Todas as sessões"],
  ])("opens %s from the sidebar", (label, heading) => {
    window.location.hash = "#new";
    render(<Prototype />);
    const nav = screen.getByRole("complementary", { name: "Navegação" });
    fireEvent.click(within(nav).getByRole("button", { name: label }));
    expect(screen.getAllByRole("heading", { name: heading }).length).toBeGreaterThan(0);
  });

  it("switches session views and splits the chat with a thread", () => {
    window.location.hash = "#chat";
    render(<Prototype />);
    fireEvent.click(screen.getByRole("button", { name: "Dividir com thread" }));
    expect(screen.getByRole("region", { name: "Thread" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Alterações" }));
    expect(screen.getByRole("list", { name: "Arquivos alterados" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(screen.getByRole("region", { name: "Terminal da sessão" })).toBeInTheDocument();
  });
});
