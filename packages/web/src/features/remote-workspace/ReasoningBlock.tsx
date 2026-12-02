// Inspired by T3 Code TimelineWorkGroupRows / ReasoningTraceContent
import { useLayoutEffect, useRef, useState } from "react";
import { Spinner } from "../../ui/Spinner";
import { ChatMarkdown } from "./ChatMarkdown";
import { Icon } from "./Icon";

const LIVE_EDGE_SLACK_PX = 8;

/** Extracts the latest meaningful line for the collapsed live reasoning preview. */
export function reasoningPreviewLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*[#>*\-+]+\s+/, "")
        .replace(/[`*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);
  const latest = lines[lines.length - 1] ?? "";
  return latest.length > 120 ? `${latest.slice(0, 119).trimEnd()}…` : latest;
}

/**
 * Collapsible live reasoning trace: stays compact while streaming so long chains
 * of thought never flood the transcript, and expands into a bounded Markdown panel.
 */
export function ReasoningBlock({
  text,
  live = true,
  defaultExpanded = false,
}: {
  text: string;
  live?: boolean;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const bodyRef = useRef<HTMLDivElement>(null);
  const atLiveEdge = useRef(true);
  const preview = reasoningPreviewLine(text);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pin scroll to live edge as reasoning text streams in.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (expanded && live && atLiveEdge.current && body) {
      body.scrollTop = body.scrollHeight;
    }
  }, [expanded, live, text.length]);

  return (
    <section
      className={`rw-reasoning-block${live ? " is-live" : ""}${expanded ? " is-open" : ""}`}
      aria-label="Raciocínio do agente"
    >
      <button
        type="button"
        className="rw-reasoning-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <span className="rw-reasoning-heading">
          {live ? <Spinner size={12} /> : <Icon name="activity" size={12} />}
          <span>{live ? "Pensando" : "Raciocínio"}</span>
        </span>
        {preview && !expanded && <span className="rw-reasoning-preview">{preview}</span>}
        <Icon name="chevron" size={11} />
      </button>
      {expanded && (
        <div
          ref={bodyRef}
          className="rw-reasoning-body"
          onScroll={(event) => {
            const el = event.currentTarget;
            atLiveEdge.current =
              el.scrollHeight - el.scrollTop - el.clientHeight <= LIVE_EDGE_SLACK_PX;
          }}
        >
          <ChatMarkdown text={text} streaming={live} />
        </div>
      )}
    </section>
  );
}
