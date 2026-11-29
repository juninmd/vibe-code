import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
  it("shows today's sessions under Hoje and flags the one with a pull request", () => {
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

  it("lets an unseen update replace the status dot so news stands out", () => {
    setup(["b"]);
    expect(screen.getByRole("img", { name: "Novidade não vista" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Em execução" })).not.toBeInTheDocument();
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
