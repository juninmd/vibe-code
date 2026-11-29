import { Icon } from "./Icon";
import { type Session, STATUS } from "./model";
import { groupSessionsByDay } from "./sessionDays";

interface SessionListProps {
  sessions: Session[];
  projectName: (projectId: string) => string;
  selectedId: string | null;
  unseen: ReadonlySet<string>;
  archivingId: string | null;
  emptyLabel: string;
  onOpen: (id: string) => void;
  onArchive: (id: string) => void;
}

/** Sidebar sessions grouped by the day they last changed (Hoje, Ontem, dates). */
export function SessionList({
  sessions,
  projectName,
  selectedId,
  unseen,
  archivingId,
  emptyLabel,
  onOpen,
  onArchive,
}: SessionListProps) {
  const groups = groupSessionsByDay(sessions);
  if (!groups.length) return <p className="rw-project-empty">{emptyLabel}</p>;
  return (
    <>
      {groups.map((group) => (
        <section key={group.label} className="rw-day-group" aria-label={group.label}>
          <h3 className="rw-day-label">{group.label}</h3>
          {group.sessions.map((session) => {
            const selected = session.id === selectedId;
            return (
              <div key={session.id} className={`rw-session-row ${selected ? "selected" : ""}`}>
                <button
                  type="button"
                  onClick={() => onOpen(session.id)}
                  className="rw-session-row-main"
                  aria-current={selected ? "page" : undefined}
                  title={`${projectName(session.projectId)} · ${session.title}`}
                >
                  <span className="rw-session-title">{session.title}</span>
                  {session.prUrl && (
                    <span className="rw-session-pr" role="img" aria-label="Com pull request">
                      <Icon name="branch" size={12} />
                    </span>
                  )}
                  {unseen.has(session.id) ? (
                    <span className="rw-unseen" role="img" aria-label="Novidade não vista" />
                  ) : (
                    <span
                      className={`rw-status-dot ${session.status}`}
                      role="img"
                      aria-label={STATUS[session.status]}
                    />
                  )}
                </button>
                <button
                  type="button"
                  className="rw-session-row-action"
                  aria-label={`Arquivar ${session.title}`}
                  title="Arquivar sessão"
                  disabled={archivingId === session.id}
                  onClick={() => onArchive(session.id)}
                >
                  <Icon name="archive" size={12} />
                </button>
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}
