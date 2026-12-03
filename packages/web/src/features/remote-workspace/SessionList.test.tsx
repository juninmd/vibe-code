import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "./model";
import { SessionList } from "./SessionList";

const base = { projectId: "p1", status: "waiting", updatedAt: new Date().toISOString() } as const;
const sessions = [
  { ...base, id: "a", title: "Corrigir login", prUrl: "https://github.com/o/r/pull/1" },
  { ...base, id: "b", title: "Novo quadro", status: "working" },
] as Session[];

function setup(unseen: string[] = []) {
  const onOpen = vi.fn();
  const onArchive = vi.fn();
  render(
    <SessionList
      sessions={sessions}
      projectName={() => "vibe-code"}
      selectedId="a"
      unseen={new Set(unseen)}
      archivingId={null}
      emptyLabel="Nenhuma sessão ainda"
      onOpen={onOpen}
      onArchive={onArchive}
    />
  );
  return { onOpen, onArchive };
}

describe("SessionList", () => {
  beforeEach(() => localStorage.clear());
  it("names the repository on every session row", () => {
    setup();
    const rows = document.querySelectorAll("[data-session-repo]");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveTextContent("vibe-code");
  });
  it("walks the rows with the arrow keys and leaves Alt chords to the global shortcuts", () => {
    localStorage.setItem("rw.sessionGrouping", "day");
    setup();
    const rows = document.querySelectorAll<HTMLElement>(".rw-session-row-main");
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(rows[1]).toHaveFocus();
    fireEvent.keyDown(rows[1], { key: "ArrowDown", altKey: true });
    expect(rows[1]).toHaveFocus();
    fireEvent.keyDown(rows[1], { key: "Home" });
    expect(rows[0]).toHaveFocus();
  });
  it("keeps the by-day grouping available and flags the one with a pull request", () => {
    localStorage.setItem("rw.sessionGrouping", "day");
    setup();
    const today = screen.getByRole("region", { name: "Hoje" });
    expect(
      within(today).getAllByRole("button", { name: /^(Corrigir login|Novo quadro)/ })
    ).toHaveLength(2);
    expect(screen.getAllByRole("img", { name: "Com pull request" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Corrigir login/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("shows the state glyph and makes an unseen session bold instead of adding a badge", () => {
    setup(["b"]);
    expect(document.querySelectorAll(".rw-state-glyph.is-working")).toHaveLength(1);
    expect(screen.getByText(/novidade não vista/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Novo quadro/ }).closest(".rw-session-row")
    ).toHaveClass("is-unseen");
  });

  it("opens and archives the right session", () => {
    const { onOpen, onArchive } = setup();
    fireEvent.click(screen.getByRole("button", { name: /^Novo quadro/ }));
    fireEvent.click(screen.getByRole("button", { name: "Arquivar Corrigir login" }));
    expect(onOpen).toHaveBeenCalledWith("b");
    expect(onArchive).toHaveBeenCalledWith("a");
  });

  it("shows the empty label when nothing matches", () => {
    render(
      <SessionList
        sessions={[]}
        projectName={() => ""}
        selectedId={null}
        unseen={new Set()}
        archivingId={null}
        emptyLabel="Nenhuma correspondência"
        onOpen={() => {}}
        onArchive={() => {}}
      />
    );
    expect(screen.getByText("Nenhuma correspondência")).toBeInTheDocument();
  });
});

describe("SessionList attention view", () => {
  const list = [
    { ...base, id: "r", title: "Pronta", status: "review" },
    { ...base, id: "w", title: "Rodando", status: "working" },
    { ...base, id: "q", title: "Pergunta", status: "working" },
  ] as Session[];
  const renderList = (extra: Partial<React.ComponentProps<typeof SessionList>> = {}) =>
    render(
      <SessionList
        sessions={list}
        projectName={() => "vibe-code"}
        selectedId={null}
        unseen={new Set()}
        archivingId={null}
        emptyLabel="Nenhuma sessão ainda"
        onOpen={vi.fn()}
        onArchive={vi.fn()}
        signals={{ questions: new Set(["q"]) }}
        {...extra}
      />
    );
  const titles = () =>
    screen.getAllByRole("button", { name: /^(Pronta|Rodando|Pergunta)/ }).map((b) => b.textContent);

  it("starts with what needs you, then work, then results", () => {
    localStorage.clear();
    renderList();
    expect(screen.getByRole("region", { name: "Precisa de você" })).toBeInTheDocument();
    expect(titles()[0]).toMatch(/^Pergunta/);
    expect(titles()[1]).toMatch(/^Rodando/);
    expect(titles()[2]).toMatch(/^Pronta/);
  });

  it("pins a session to the top and remembers it", () => {
    localStorage.clear();
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "Fixar Pronta" }));
    expect(screen.getByRole("region", { name: "Fixadas" })).toBeInTheDocument();
    expect(titles()[0]).toMatch(/^Pronta/);
    expect(localStorage.getItem("rw.pinnedSessions")).toBe('["r"]');
  });

  it("filters by state and says so when nothing matches", () => {
    localStorage.clear();
    renderList();
    fireEvent.click(screen.getByRole("button", { name: /Filtros/ }));
    fireEvent.click(screen.getByLabelText("Com PR"));
    expect(screen.getByText("Nenhuma sessão com esses filtros.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar" }));
    expect(titles()).toHaveLength(3);
  });

  it("renames on double click and ignores Escape", () => {
    localStorage.clear();
    const onRename = vi.fn();
    renderList({ onRename });
    fireEvent.doubleClick(screen.getByRole("button", { name: /^Rodando/ }));
    const input = screen.getByRole("textbox", { name: "Renomear sessão" });
    fireEvent.change(input, { target: { value: "Novo nome" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("w", "Novo nome");
    fireEvent.doubleClick(screen.getByRole("button", { name: /^Pronta/ }));
    const second = screen.getByRole("textbox", { name: "Renomear sessão" });
    fireEvent.change(second, { target: { value: "Descartado" } });
    fireEvent.keyDown(second, { key: "Escape" });
    expect(onRename).toHaveBeenCalledTimes(1);
  });

  it("selects with ctrl-click and shift-click, and asks before deleting", () => {
    localStorage.clear();
    const onDeleteMany = vi.fn();
    const onOpen = vi.fn();
    renderList({ onDeleteMany, onOpen });
    fireEvent.click(screen.getByRole("button", { name: /^Pergunta/ }), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: /^Pronta/ }), { shiftKey: true });
    expect(screen.getByText("3 selecionadas")).toBeInTheDocument();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(onDeleteMany).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apagar 3? Confirmar" }));
    expect(onDeleteMany).toHaveBeenCalledWith(expect.arrayContaining(["q", "w", "r"]));
  });

  it("can group by day again", () => {
    localStorage.clear();
    renderList();
    fireEvent.click(screen.getByRole("button", { name: /Filtros/ }));
    fireEvent.click(screen.getByLabelText("Dia"));
    expect(screen.getByRole("region", { name: "Hoje" })).toBeInTheDocument();
  });
});

describe("SessionList creation progress", () => {
  it("shows the preparing line and offers Retry after a failed launch", () => {
    localStorage.clear();
    const onRetry = vi.fn();
    const one = [{ ...base, id: "n", title: "Nova" }] as Session[];
    const props = {
      sessions: one,
      projectName: () => "p",
      selectedId: null,
      unseen: new Set<string>(),
      archivingId: null,
      emptyLabel: "x",
      onOpen: vi.fn(),
      onArchive: vi.fn(),
      onRetry,
    };
    const { rerender } = render(<SessionList {...props} signals={{ creating: new Set(["n"]) }} />);
    expect(screen.getByText("Preparando a worktree…")).toBeInTheDocument();
    rerender(<SessionList {...props} signals={{ launchErrors: new Map([["n", "ENOSPC"]]) }} />);
    expect(screen.getByText(/Falhou ao iniciar: ENOSPC/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledWith("n");
  });
});

describe("SessionList undo archive, jump hints and inline confirm", () => {
  it("renders the inline undo archive notice and triggers undo and dismiss", () => {
    localStorage.clear();
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    render(
      <SessionList
        sessions={sessions}
        projectName={() => "vibe-code"}
        selectedId="a"
        unseen={new Set()}
        archivingId={null}
        emptyLabel="Nenhuma sessão ainda"
        onOpen={vi.fn()}
        onArchive={vi.fn()}
        undoArchive={{ id: "z", title: "Sessão arquivada", onUndo, onDismiss }}
      />
    );
    expect(screen.getByRole("status")).toHaveTextContent("Arquivada: Sessão arquivada");
    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dispensar aviso de arquivo" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("shows 1-9 jump hint badges while holding Alt and hides them on release", () => {
    localStorage.clear();
    setup();
    expect(document.querySelectorAll("[data-jump-hint]")).toHaveLength(0);
    fireEvent.keyDown(window, { key: "Alt", altKey: true });
    const hints = [...document.querySelectorAll("[data-jump-hint]")].map((el) => el.textContent);
    expect(hints).toEqual(["1", "2"]);
    fireEvent.keyUp(window, { key: "Alt", altKey: false });
    expect(document.querySelectorAll("[data-jump-hint]")).toHaveLength(0);
  });

  it("disarms the bulk delete button on Escape without clearing selection", () => {
    localStorage.clear();
    const onDeleteMany = vi.fn();
    render(
      <SessionList
        sessions={sessions}
        projectName={() => "vibe-code"}
        selectedId="a"
        unseen={new Set()}
        archivingId={null}
        emptyLabel="Nenhuma sessão ainda"
        onOpen={vi.fn()}
        onArchive={vi.fn()}
        onDeleteMany={onDeleteMany}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /^Corrigir login/ }), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(screen.getByRole("button", { name: "Apagar 1? Confirmar" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Apagar" })).toBeInTheDocument();
    expect(onDeleteMany).not.toHaveBeenCalled();
  });
});
