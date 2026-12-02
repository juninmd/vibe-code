// Inspired by T3 Code CollapsibleUserMessageBody & useTallEnoughToFold
import { useLayoutEffect, useRef, useState } from "react";
import { ChatMarkdown } from "./ChatMarkdown";

const FOLD_THRESHOLD_PX = 352; // 2 × 11rem at 16px base font size.
const FALLBACK_LINE_THRESHOLD = 14;
const FALLBACK_CHAR_THRESHOLD = 900;

export function exceedsFallbackFoldThreshold(text: string): boolean {
  if (text.length >= FALLBACK_CHAR_THRESHOLD) return true;
  return text.split(/\r?\n/).length >= FALLBACK_LINE_THRESHOLD;
}

/**
 * Keeps tall pasted prompts (logs, diffs, specs) scannable by folding them to 11rem
 * with a fade mask and an inverse expand/collapse toggle. Auto-expands during in-thread Find.
 */
export function CollapsibleUserMessage({
  text,
  forceExpand = false,
}: {
  text: string;
  forceExpand?: boolean;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [tallEnough, setTallEnough] = useState(() => exceedsFallbackFoldThreshold(text));

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = (observedHeight?: number) => {
      const height = observedHeight ?? content.offsetHeight;
      if (height > 0) {
        setTallEnough(height >= FOLD_THRESHOLD_PX);
      } else {
        setTallEnough(exceedsFallbackFoldThreshold(text));
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const blockSize = entry?.borderBoxSize?.[0]?.blockSize ?? entry?.contentRect.height;
      measure(blockSize);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);

  const isCollapsed = tallEnough && !expanded && !forceExpand;

  return (
    <div className="rw-user-body-wrap">
      <div
        className={`rw-user-body${isCollapsed ? " is-collapsed" : ""}`}
        data-collapsed={isCollapsed ? "true" : "false"}
      >
        <div ref={contentRef}>
          <ChatMarkdown text={text} />
        </div>
      </div>
      {tallEnough && !forceExpand && (
        <div className="rw-user-fold-bar">
          <button
            type="button"
            className="rw-user-fold-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? "Mostrar menos" : "Mostrar mensagem completa"}
          </button>
        </div>
      )}
    </div>
  );
}
