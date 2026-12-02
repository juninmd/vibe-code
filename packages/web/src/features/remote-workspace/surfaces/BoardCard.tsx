import type { TaskWithRun } from "@vibe-code/shared";
import type { ReactNode } from "react";
import { agentState } from "../agentStatus";
import { Icon } from "../Icon";
import { sessionFromTask, sessionTitle } from "../model";
import { StateGlyph } from "../StateGlyph";
import { type BoardCard as Card, elapsed, prNumber } from "./board";

function EngineMark({ engine }: { engine: string | null | undefined }) {
  const name = engine ?? "auto";
  return (
    <span className="rw-kcard-engine" data-engine={name} title={name} aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/** One kanban card: title, branch, PR line (avatars, comments) and the live activity footer. */
export function BoardCard({
  card,
  now,
  onOpen,
  conflict,
}: {
  card: Card;
  now: number;
  onOpen: (task: TaskWithRun) => void;
  /** Marker for conflict-resolution sessions, so they stand out on the board. */
  conflict?: ReactNode;
}) {
  const { task, pr, activity } = card;
  const number = pr?.number ?? prNumber(task.prUrl);
  const title = sessionTitle(task);
  return (
    <article className={`rw-kcard is-${card.column} ${conflict ? "has-conflict" : ""}`}>
      <button
        type="button"
        className="rw-kcard-main"
        onClick={() => onOpen(task)}
        aria-label={`${title}, ${activity.text}`}
      >
        <span className="rw-kcard-title">
          <StateGlyph state={agentState(sessionFromTask(task))} />
          <EngineMark engine={task.latestRun?.engine ?? task.engine} />
          <strong>{title}</strong>
        </span>
        {conflict}
        {task.branchName && (
          <span className="rw-kcard-branch">
            <Icon name="branch" size={12} />
            <span>{task.branchName}</span>
          </span>
        )}
      </button>
      {number !== null && task.prUrl && (
        <div className="rw-kcard-pr">
          <a href={task.prUrl} target="_blank" rel="noreferrer" aria-label={`Abrir PR #${number}`}>
            <Icon name="pr" size={13} />#{number}
          </a>
          {pr && pr.people.length > 0 && (
            <span className="rw-kcard-people">
              {pr.people.map((person) => (
                <img
                  key={person.login}
                  src={person.avatarUrl}
                  alt={person.login}
                  title={person.login}
                />
              ))}
            </span>
          )}
          {pr && pr.comments > 0 && (
            <span className="rw-kcard-comments" title={`${pr.comments} comentários`}>
              <Icon name="comment" size={12} />
              {pr.comments}
            </span>
          )}
        </div>
      )}
      <footer className="rw-kcard-foot">
        <span className={`rw-kcard-activity tone-${activity.tone}`}>
          {(activity.tone === "live" || activity.tone === "pending") && (
            <i className="rw-kcard-spinner" aria-hidden="true" />
          )}
          {activity.text}
        </span>
        <time dateTime={task.updatedAt}>{elapsed(task.updatedAt, now)}</time>
      </footer>
    </article>
  );
}
