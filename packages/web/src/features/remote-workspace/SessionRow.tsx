import { memo, useId, useRef, useState } from "react";
import { AGENT_STATE_LABEL, type AgentState, needsYou } from "./agentStatus";
import { relativeTime } from "./chatView";
import { Icon } from "./Icon";
import type { Session } from "./model";
import { StateGlyph } from "./StateGlyph";

export interface SessionRowProps {
  session: Session;
  state: AgentState;
  projectName: string;
  current: boolean;
  unseen: boolean;
  pinned: boolean;
  checked: boolean;
  archiving: boolean;
  /** Handlers receive the session id, so the list can pass one stable function to every row. */
  onActivate: (id: string, event: React.MouseEvent | React.KeyboardEvent) => void;
  onTogglePin: (id: string) => void;
  onArchive: (id: string) => void;
  onRename?: (id: string, title: string) => void;
  /** Launch failure shown under the title, with Retry. */
  launchError?: string;
  onRetry?: (id: string) => void;
  /** 1-based jump shortcut index (1–9) shown when the jump modifier is held. */
  jumpIndex?: number;
  showJumpHint?: boolean;
}

const SHOWS_STATE_LINE = (state: AgentState) =>
  needsYou(state) || state === "failed" || state === "unconfirmed";

/** One session: glyph, title (bold when unseen, double-click to rename), age and hover actions. */
export const SessionRow = memo(function SessionRow(props: SessionRowProps) {
  const { session, state, current, unseen, pinned, checked, jumpIndex, showJumpHint } = props;
  const [renaming, setRenaming] = useState(false);
  const cancelled = useRef(false);
  const commit = (value: string) => {
    setRenaming(false);
    const title = value.trim();
    if (!cancelled.current && title && title !== session.title) props.onRename?.(session.id, title);
    cancelled.current = false;
  };
  const canRename = !!props.onRename;
  const creating = state === "creating";
  const descriptionId = useId();
  const displayJumpHint = Boolean(
    showJumpHint && jumpIndex !== undefined && jumpIndex >= 1 && jumpIndex <= 9
  );
  return (
    <div
      data-session-row={session.id}
      className={`rw-session-row ${current ? "selected" : ""} ${checked ? "is-checked" : ""} ${unseen ? "is-unseen" : ""}`}
    >
      {renaming ? (
        <input
          className="rw-session-rename"
          aria-label="Renomear sessão"
          defaultValue={session.title}
          // biome-ignore lint/a11y/noAutofocus: the field replaces the title the user just chose to edit
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => commit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              cancelled.current = true;
              event.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          onClick={(event) => props.onActivate(session.id, event)}
          onDoubleClick={canRename ? () => setRenaming(true) : undefined}
          onKeyDown={(event) => {
            if (event.key === "F2" && canRename) setRenaming(true);
          }}
          className="rw-session-row-main"
          aria-current={current ? "page" : undefined}
          aria-pressed={checked || undefined}
          aria-describedby={descriptionId}
          title={`${props.projectName} · ${session.title}${canRename ? " (duplo clique para renomear)" : ""}`}
        >
          <StateGlyph state={state} decorative />
          <span className="rw-session-text">
            <span className="rw-session-title">{session.title}</span>
            {props.projectName && (
              <span className="rw-session-repo" data-session-repo>
                <Icon name="folder" size={11} />
                {props.projectName}
              </span>
            )}
            {creating && (
              <span className="rw-session-state is-creating">Preparando a worktree…</span>
            )}
            {props.launchError && (
              <span className="rw-session-state is-failed" title={props.launchError}>
                Falhou ao iniciar: {props.launchError}
              </span>
            )}
            {!props.launchError && SHOWS_STATE_LINE(state) && (
              <span className={`rw-session-state is-${state}`} aria-hidden="true">
                {AGENT_STATE_LABEL[state]}
              </span>
            )}
          </span>
          {session.prUrl && (
            <span className="rw-session-pr" role="img" aria-label="Com pull request">
              <Icon name="branch" size={12} />
            </span>
          )}
          {displayJumpHint ? (
            <kbd className="rw-jump-hint" data-jump-hint={jumpIndex}>
              {jumpIndex}
            </kbd>
          ) : (
            <span className="rw-session-age" aria-hidden="true">
              {relativeTime(session.updatedAt)}
            </span>
          )}
        </button>
      )}
      {(props.launchError || creating) && (
        <div className="rw-session-progress">
          {creating && <span className="rw-progress-bar" aria-hidden="true" />}
          {props.launchError && props.onRetry && (
            <button
              type="button"
              className="rw-list-link"
              onClick={() => props.onRetry?.(session.id)}
            >
              Tentar de novo
            </button>
          )}
        </div>
      )}
      <span id={descriptionId} className="rw-sr-only">
        {AGENT_STATE_LABEL[state]}
        {unseen ? ", novidade não vista" : ""}, {relativeTime(session.updatedAt)}
      </span>
      <button
        type="button"
        className={`rw-session-row-action rw-session-pin ${pinned ? "is-on" : ""}`}
        aria-label={`${pinned ? "Desafixar" : "Fixar"} ${session.title}`}
        aria-pressed={pinned}
        title={pinned ? "Desafixar" : "Fixar no topo"}
        onClick={() => props.onTogglePin(session.id)}
      >
        <Icon name="pin" size={12} />
      </button>
      <button
        type="button"
        className="rw-session-row-action"
        aria-label={`Arquivar ${session.title}`}
        title="Arquivar sessão"
        disabled={props.archiving}
        onClick={() => props.onArchive(session.id)}
      >
        <Icon name="archive" size={12} />
      </button>
    </div>
  );
});
