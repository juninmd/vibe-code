import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../../api/client";
import { EmptyState } from "../../../ui/EmptyState";
import { Icon } from "../Icon";
import { sessionTitle } from "../model";
import type { Workspace } from "../WorkspaceViews";
import { BoardCard } from "./BoardCard";
import { BOARD_COLUMNS, elapsed, groupBoard } from "./board";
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
    enabled: !!workspace.server && withPr.length > 0,
    refetchInterval: PR_REFRESH_MS,
    staleTime: PR_REFRESH_MS / 2,
  });
  const columns = useMemo(() => groupBoard(tasks, prs.data ?? {}), [tasks, prs.data]);
  const archived = tasks.filter((t) => t.status === "archived");
  const [showArchived, setShowArchived] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (!workspace.server)
    return (
      <div className="rw-overview">
        <SurfaceHeading title="Quadro" description="Sessões por etapa." count={0} />
        <EmptyState
          className="rw-empty-slot"
          icon={<Icon name="grid" size={26} />}
          title="Disponível com o servidor"
          description="Conecte ao servidor em Configurações para ver as sessões reais."
        />
      </div>
    );

  const total = BOARD_COLUMNS.reduce((sum, c) => sum + columns[c.id].length, 0);
  return (
    <div className="rw-overview rw-board-view">
      <SurfaceHeading
        title="Quadro"
        description="Colunas seguem o estado real: execução, você, CI e revisões do PR."
        count={total}
      />
      <div className="rw-kanban">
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
      </div>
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
