import { useEffect, useRef, useState } from "react";
import { Spinner } from "../../ui/Spinner";
import { CopyButton } from "./CopyButton";
import { isAtBottom } from "./chatView";
import { Icon } from "./Icon";
import { formatLiveLogsForCopy, formatLogTimestamp, type LiveLogLine } from "./liveLogStream";

export interface LiveSessionTerminalProps {
  lines: ReadonlyArray<LiveLogLine>;
  working: boolean;
  wsConnected: boolean;
  loading?: boolean;
  projectName?: string;
  branch?: string;
}

export function LiveSessionTerminal({
  lines,
  working,
  wsConnected,
  loading = false,
  projectName,
  branch,
}: LiveSessionTerminalProps) {
  const [follow, setFollow] = useState(true);
  const outputRef = useRef<HTMLDivElement>(null);
  const lineCount = lines.length;
  const lastKey = lines[lineCount - 1]?.key ?? "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when new log lines arrive while following.
  useEffect(() => {
    if (!follow) return;
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [follow, lineCount, lastKey]);

  const toggleFollow = () => {
    setFollow((current) => {
      const next = !current;
      if (next && outputRef.current) {
        outputRef.current.scrollTop = outputRef.current.scrollHeight;
      }
      return next;
    });
  };

  return (
    <div className="rw-terminal rw-live-stream">
      <div className="rw-terminal-bar rw-live-stream-bar">
        <span className={`rw-status-dot ${working ? "working" : "waiting"}`} />
        <span className="rw-live-stream-title">
          {projectName ?? "Sessão"}
          {branch && branch !== "—" ? (
            <>
              {" "}
              <span className="rw-dim">/</span> {branch}
            </>
          ) : null}
        </span>
        <span
          className={`rw-live-stream-badge ${working ? "is-live" : "is-done"}`}
          role="status"
          aria-live="polite"
        >
          {working ? "Executando" : "Concluído"}
        </span>
        {!wsConnected && (
          <span
            className="rw-live-stream-conn"
            title="WebSocket desconectado. Atualizando por polling."
          >
            Polling
          </span>
        )}
        <div className="rw-live-stream-controls">
          <button
            type="button"
            className={`rw-live-follow-btn${follow ? " is-active" : ""}`}
            aria-pressed={follow}
            onClick={toggleFollow}
          >
            <Icon name="arrow" size={12} />
            <span>Seguir saída</span>
          </button>
          <CopyButton
            text={() => formatLiveLogsForCopy(lines)}
            label="Copiar saída"
            className="rw-live-copy-btn"
          />
        </div>
      </div>
      <section
        ref={outputRef}
        className="rw-live-stream-output"
        aria-label="Saída ao vivo da sessão"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable.
        tabIndex={0}
        onScroll={(event) => {
          const bottom = isAtBottom(event.currentTarget);
          if (!bottom && follow) setFollow(false);
          else if (bottom && !follow) setFollow(true);
        }}
      >
        {lines.length === 0 ? (
          <div className="rw-live-stream-empty" role="status">
            {(working || loading) && <Spinner size={13} />}
            <span>
              {loading
                ? "Carregando saída da sessão…"
                : working
                  ? "Aguardando saída da execução…"
                  : "Nenhuma saída registrada nesta sessão ainda."}
            </span>
          </div>
        ) : (
          <div className="rw-live-stream-lines">
            {lines.map((line) => {
              const time = formatLogTimestamp(line.timestamp);
              return (
                <div key={line.key} className={`rw-live-line is-${line.kind}`}>
                  {time && <span className="rw-live-time">{time}</span>}
                  <span className="rw-live-stream-tag">{line.stream}</span>
                  <span className="rw-live-text">{line.content}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
