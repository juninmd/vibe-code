// Inspired by T3 Code WorkLog / TimelineWorkGroupRows / V2ItemInspector
import { useLayoutEffect, useRef } from "react";
import { Spinner } from "../../ui/Spinner";
import { ChatMarkdown } from "./ChatMarkdown";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";
import {
  formatDurationMs,
  formatToolInput,
  summarizeWork,
  type WorkEntry,
  type WorkKind,
} from "./workEntries";

const ICONS: Record<WorkKind, Parameters<typeof Icon>[0]["name"]> = {
  read: "file",
  edit: "code",
  command: "terminal",
  search: "search",
  web: "cloud",
  think: "activity",
  other: "settings",
};

type RowState = "running" | "failed" | "done";

const STATE_LABEL: Record<RowState, string> = {
  running: "em andamento",
  failed: "falhou",
  done: "concluído",
};

const LIVE_EDGE_SLACK_PX = 8;

/** One tool call: the kind, its target, timing/exit metadata, and rich inspector when expanded. */
function WorkRow({ entry, pending }: { entry: WorkEntry; pending: boolean }) {
  const state: RowState = entry.failed ? "failed" : pending ? "running" : "done";
  const formattedInput = formatToolInput(entry.input);
  const inputText = formattedInput ?? entry.detail;
  const hasOutput = Boolean(entry.output);
  const hasStructuredInput = Boolean(formattedInput && formattedInput !== entry.detail);
  const duration = formatDurationMs(entry.durationMs);
  const hasNonZeroExit = typeof entry.exitCode === "number" && entry.exitCode !== 0;
  const expandable = Boolean(entry.detail || entry.result || hasOutput || formattedInput);

  const head = (
    <>
      <span className={`rw-worklog-icon is-${entry.kind}`} aria-hidden="true">
        <Icon name={ICONS[entry.kind]} size={12} />
      </span>
      <span className="rw-worklog-label">{entry.label}</span>
      {entry.detail && <code>{entry.detail}</code>}
      <span className="rw-worklog-state">
        {hasNonZeroExit && <span className="rw-worklog-exit">exit {entry.exitCode}</span>}
        {duration && <span className="rw-worklog-duration">{duration}</span>}
        {entry.result && <span className="rw-worklog-result">{entry.result}</span>}
        {state === "running" ? (
          <Spinner size={11} />
        ) : (
          <Icon name={state === "failed" ? "close" : "check"} size={11} />
        )}
        <span className="rw-sr-only">{STATE_LABEL[state]}</span>
      </span>
    </>
  );

  if (!expandable) {
    return (
      <li className={`rw-worklog-row is-${state}`}>
        <div className="rw-worklog-line">{head}</div>
      </li>
    );
  }

  return (
    <li className={`rw-worklog-row is-${state}`}>
      <details>
        <summary>{head}</summary>
        <div className="rw-worklog-body">
          {entry.kind === "think" && entry.detail ? (
            <div className="rw-worklog-thought">
              <span>Raciocínio</span>
              <ChatMarkdown text={entry.detail} />
            </div>
          ) : (
            <>
              {inputText && (
                <div>
                  <span>Entrada{entry.toolName ? ` · ${entry.toolName}` : ""}</span>
                  {hasStructuredInput ? (
                    <pre className="rw-worklog-pre">{inputText}</pre>
                  ) : (
                    <code>{inputText}</code>
                  )}
                  <CopyButton
                    className="rw-worklog-copy"
                    text={inputText}
                    label={entry.kind === "command" ? "Copiar comando" : "Copiar detalhe"}
                  />
                </div>
              )}
              {hasOutput && entry.output && (
                <div>
                  <span>Saída</span>
                  {entry.truncated && (
                    <p className="rw-worklog-truncated" role="note">
                      Saída anterior truncada
                    </p>
                  )}
                  <pre className="rw-worklog-output">{entry.output}</pre>
                  <CopyButton
                    className="rw-worklog-copy"
                    text={entry.output}
                    label="Copiar saída"
                  />
                </div>
              )}
              {entry.result && (
                <div>
                  <span>Resultado</span>
                  <p>{entry.result}</p>
                </div>
              )}
            </>
          )}
        </div>
      </details>
    </li>
  );
}

export function WorkLog({ entries, live }: { entries: WorkEntry[]; live: boolean }) {
  const listRef = useRef<HTMLOListElement>(null);
  const atLiveEdge = useRef(true);
  const failed = entries.some((entry) => entry.failed);
  const title = live ? "Trabalhando" : failed ? "Falhou em parte" : "Trabalhou";

  // biome-ignore lint/correctness/useExhaustiveDependencies: pin to the live edge whenever entries grow during an active run.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (live && atLiveEdge.current && list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [live, entries.length]);

  return (
    <details
      className={`rw-worklog${live ? " is-live" : ""}${failed ? " is-failed" : ""}`}
      open={live || undefined}
    >
      <summary>
        <span className={`rw-worklog-mark ${failed ? "failed" : live ? "live" : ""}`}>
          <Icon name={failed ? "close" : live ? "activity" : "check"} size={12} />
        </span>
        <span className="rw-worklog-title">{title}</span>
        <span className="rw-worklog-count">{summarizeWork(entries)}</span>
        <Icon name="chevron" size={11} />
      </summary>
      <ol
        ref={listRef}
        className="rw-worklog-list"
        onScroll={(event) => {
          const el = event.currentTarget;
          atLiveEdge.current =
            el.scrollHeight - el.scrollTop - el.clientHeight <= LIVE_EDGE_SLACK_PX;
        }}
      >
        {entries.map((entry, index) => (
          <WorkRow
            // biome-ignore lint/suspicious/noArrayIndexKey: entries are append-only within a segment.
            key={index}
            entry={entry}
            pending={live && index === entries.length - 1 && !entry.result && !entry.output}
          />
        ))}
      </ol>
    </details>
  );
}
