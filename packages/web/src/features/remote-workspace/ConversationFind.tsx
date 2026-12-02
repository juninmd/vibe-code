import { useEffect, useRef, useState } from "react";
import { collectMatches, formatFindCount, stepIndex } from "./chatFind";
import { Icon } from "./Icon";

type HighlightRegistry = {
  set(name: string, value: unknown): void;
  delete(name: string): void;
};
const registry = (): HighlightRegistry | undefined =>
  (CSS as unknown as { highlights?: HighlightRegistry }).highlights;
const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown })
  .Highlight;

/**
 * Ctrl/Cmd+F over the transcript (T3 Code's thread find). Highlights through the CSS
 * Custom Highlight API where it exists; the active hit is scrolled into view either way.
 * `refreshKey` re-runs the search as streamed text lands.
 */
export function ConversationFind({
  root,
  refreshKey,
  onClose,
}: {
  root: React.RefObject<HTMLElement | null>;
  refreshKey: number;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const [total, setTotal] = useState(0);
  const ranges = useRef<Range[]>([]);
  const input = useRef<HTMLInputElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey re-collects matches while text streams.
  useEffect(() => {
    const el = root.current;
    ranges.current = el ? collectMatches(el, query) : [];
    setTotal(ranges.current.length);
    setIndex((current) =>
      ranges.current.length ? Math.min(Math.max(current, 0), ranges.current.length - 1) : -1
    );
  }, [query, refreshKey, root]);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: query and refreshKey re-apply highlights over freshly collected ranges.
  useEffect(() => {
    const api = registry();
    if (api && HighlightCtor) {
      if (ranges.current.length) {
        api.set("rw-find", new HighlightCtor(...ranges.current));
        const active = ranges.current[index];
        if (active) api.set("rw-find-active", new HighlightCtor(active));
      } else {
        api.delete("rw-find");
        api.delete("rw-find-active");
      }
    }
    ranges.current[index]?.startContainer.parentElement?.scrollIntoView({
      block: "center",
      behavior: "auto",
    });
  }, [index, total, query, refreshKey]);
  useEffect(
    () => () => {
      registry()?.delete("rw-find");
      registry()?.delete("rw-find-active");
    },
    []
  );
  const step = (direction: 1 | -1) => setIndex((current) => stepIndex(current, total, direction));
  const count = formatFindCount(index, total, query);
  return (
    <search className="rw-find" data-find-skip aria-label="Buscar na conversa">
      <Icon name="search" size={13} />
      <input
        ref={input}
        type="search"
        aria-label="Buscar na conversa"
        placeholder="Buscar na conversa"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className="rw-find-count" aria-live="polite">
        {count}
      </span>
      <button
        type="button"
        aria-label="Resultado anterior"
        disabled={!total}
        onClick={() => step(-1)}
      >
        <span aria-hidden="true" className="rw-find-up">
          <Icon name="chevron" size={12} />
        </span>
      </button>
      <button
        type="button"
        aria-label="Próximo resultado"
        disabled={!total}
        onClick={() => step(1)}
      >
        <span aria-hidden="true" className="rw-find-down">
          <Icon name="chevron" size={12} />
        </span>
      </button>
      <button type="button" aria-label="Fechar busca" onClick={onClose}>
        <Icon name="close" size={12} />
      </button>
    </search>
  );
}
