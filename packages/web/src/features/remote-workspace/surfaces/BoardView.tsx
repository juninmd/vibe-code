import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import { Icon } from "../Icon";
import { sessionTitle } from "../model";
import type { Workspace } from "../WorkspaceViews";
import { BoardCard } from "./BoardCard";
import { BOARD_COLUMNS, elapsed, groupBoard } from "./board";
import { type BoardFilters, filterBoard, hasFilters, noFilters, PR_FILTERS } from "./boardFilters";
import { SurfaceHeading } from "./SurfaceHeading";

const PR_REFRESH_MS = 60_000;

/** Kanban of live sessions: columns follow the run, the operator and the PR (CI, reviews). */
export function BoardView({
  workspace,
  onOpen,
}: {
  workspace: Workspace;
  onOpen: (id: string) => void;
}) {
  const tasks = workspace.data.data?.tasks ?? [];
  const withPr = useMemo(
    () =>
      tasks
        .filter((t) => t.prUrl && t.status !== "archived" && t.status !== "done")
        .map((t) => t.id)
        .slice(0, 60),
    [tasks]
  );
  const prs = useQuery({
    queryKey: ["pr-status", withPr],
    queryFn: () => api.prStatus.list(withPr),
    enabled: withPr.length > 0,
    refetchInterval: PR_REFRESH_MS,
    staleTime: PR_REFRESH_MS / 2,
  });
  const [filters, setFilters] = useState<BoardFilters>(noFilters);
  const all = useMemo(() => groupBoard(tasks, prs.data ?? {}), [tasks, prs.data]);
  const columns = useMemo(() => filterBoard(all, filters), [all, filters]);
  const archived = tasks.filter((t) => t.status === "archived");
  const [showArchived, setShowArchived] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // On a phone one column fills the screen; open the board on the first column
  // that actually has cards instead of parking the person on an empty one.
  const kanbanRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const board = kanbanRef.current;
    if (!board || !window.matchMedia("(max-width: 767px)").matches) return;
    const firstWithCards = BOARD_COLUMNS.find(({ id }) => columns[id].length > 0);
    if (!firstWithCards) return;
    const target = board.querySelector<HTMLElement>(`.rw-kcol.is-${firstWithCards.id}`);
    if (target) board.scrollLeft = target.offsetLeft - board.offsetLeft;
  }, [columns]);

  const total = BOARD_COLUMNS.reduce((sum, c) => sum + columns[c.id].length, 0);
  return (
    <div className="rw-overview rw-board-view">
      <SurfaceHeading
        title="Quadro"
        description="Colunas seguem o estado real: execução, você, CI e revisões do PR."
        count={total}
      />
      <div className="rw-board-filters">
        <input
          type="search"
          aria-label="Buscar no quadro"
          placeholder="Buscar sessão ou branch"
          value={filters.query}
          onChange={(event) => setFilters({ ...filters, query: event.target.value })}
        />
        {PR_FILTERS.map(({ id, label }) => {
          const on = filters.pr.has(id);
          return (
            <button
              type="button"
              key={id}
              className={`rw-board-chip ${on ? "is-on" : ""}`}
              aria-pressed={on}
              onClick={() => {
                const next = new Set(filters.pr);
                on ? next.delete(id) : next.add(id);
                setFilters({ ...filters, pr: next });
              }}
            >
              {label}
              {on && <span aria-hidden="true"> ×</span>}
            </button>
          );
        })}
        {hasFilters(filters) && (
          <button type="button" className="rw-board-clear" onClick={() => setFilters(noFilters())}>
            Limpar tudo
          </button>
        )}
      </div>
      {/* Scrollable on phones: keyboard users need to focus it to pan the columns. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region must be focusable (WCAG 2.1.1) */}
      <section className="rw-kanban" ref={kanbanRef} aria-label="Colunas do quadro" tabIndex={0}>
        {BOARD_COLUMNS.map(({ id, label }) => (
          <section
            key={id}
            aria-label={`${label}, ${columns[id].length}`}
            className={`rw-kcol is-${id}`}
          >
            <header>
              <span className="rw-kcol-dot" aria-hidden="true" />
              <h2>{label}</h2>
              <span className="rw-kcol-count">{columns[id].length}</span>
            </header>
            <div className="rw-kcol-cards">
              {columns[id].map((card) => (
                <BoardCard
                  key={card.task.id}
                  card={card}
                  now={now}
                  onOpen={(t) => onOpen(t.id)}
                  conflict={
                    card.task.tags.includes("conflict-resolution") && (
                      <span className="rw-conflict-badge is-conflict">Merge conflict</span>
                    )
                  }
                />
              ))}
            </div>
          </section>
        ))}
      </section>
      <footer className="rw-kanban-foot">
        <button
          type="button"
          aria-expanded={showArchived}
          disabled={archived.length === 0}
          onClick={() => setShowArchived((open) => !open)}
        >
          <Icon name="archive" size={14} />
          Sessões arquivadas <span>{archived.length}</span>
        </button>
        {showArchived && (
          <ul>
            {archived.map((task) => (
              <li key={task.id}>
                <button type="button" onClick={() => onOpen(task.id)}>
                  <span>{sessionTitle(task)}</span>
                  <time dateTime={task.updatedAt}>{elapsed(task.updatedAt, now)}</time>
                </button>
              </li>
            ))}
          </ul>
        )}
      </footer>
    </div>
  );
}
