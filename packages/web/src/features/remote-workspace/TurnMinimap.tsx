// Inspired by T3 Code TimelineMinimap
import { useEffect, useRef, useState } from "react";
import type { TurnMinimapEntry } from "./chatView";
import { Icon } from "./Icon";

export const MIN_TURNS_FOR_MINIMAP = 3;

export interface TurnMinimapProps {
  entries: readonly TurnMinimapEntry[];
  activeIndex: number;
  onSelect: (entry: TurnMinimapEntry) => void;
}

/**
 * Edge turn rail for multi-turn sessions: shows one hairline tick per user turn,
 * hover/focus preview, click & keyboard jump, and Prev/Next turn navigation.
 * Also responds to global `rw:turn-prev` / `rw:turn-next` events for Command Palette parity.
 */
export function TurnMinimap({ entries, activeIndex, onSelect }: TurnMinimapProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const clampedActive =
    entries.length === 0 ? -1 : Math.max(0, Math.min(activeIndex, entries.length - 1));
  const latestRef = useRef({ entries, clampedActive, onSelect });
  latestRef.current = { entries, clampedActive, onSelect };

  useEffect(() => {
    const step = (delta: -1 | 1) => {
      const { entries: list, clampedActive: current, onSelect: select } = latestRef.current;
      if (list.length === 0) return;
      const next = Math.max(0, Math.min(list.length - 1, (current < 0 ? 0 : current) + delta));
      const target = list[next];
      if (target) select(target);
    };
    const onPrev = () => step(-1);
    const onNext = () => step(1);
    window.addEventListener("rw:turn-prev", onPrev);
    window.addEventListener("rw:turn-next", onNext);
    return () => {
      window.removeEventListener("rw:turn-prev", onPrev);
      window.removeEventListener("rw:turn-next", onNext);
    };
  }, []);

  if (entries.length < MIN_TURNS_FOR_MINIMAP) return null;

  const previewIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < entries.length
      ? hoveredIndex
      : null;
  const previewEntry = previewIndex !== null ? entries[previewIndex] : null;
  const previousEntry = clampedActive > 0 ? entries[clampedActive - 1] : null;
  const nextEntry = clampedActive < entries.length - 1 ? entries[clampedActive + 1] : null;

  const moveFocusIndex = (next: number) => {
    const clamped = Math.max(0, Math.min(entries.length - 1, next));
    setHoveredIndex(clamped);
  };

  return (
    <nav className="rw-minimap" aria-label="Navegação por turnos" data-testid="turn-minimap">
      <button
        type="button"
        className="rw-minimap-step rw-minimap-prev"
        aria-label="Turno anterior"
        title="Turno anterior"
        disabled={!previousEntry}
        onClick={() => previousEntry && onSelect(previousEntry)}
      >
        <Icon name="chevron" size={12} />
      </button>

      <div
        className="rw-minimap-rail"
        role="listbox"
        tabIndex={0}
        aria-label="Turnos da conversa"
        aria-activedescendant={previewEntry ? `rw-minimap-tick-${previewEntry.key}` : undefined}
        onMouseLeave={() => setHoveredIndex(null)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setHoveredIndex(null);
          }
        }}
        onFocus={() => {
          setHoveredIndex((current) => (current === null ? Math.max(0, clampedActive) : current));
        }}
        onKeyDown={(event) => {
          const base = hoveredIndex ?? Math.max(0, clampedActive);
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveFocusIndex(base + 1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            moveFocusIndex(base - 1);
          } else if (event.key === "Home") {
            event.preventDefault();
            moveFocusIndex(0);
          } else if (event.key === "End") {
            event.preventDefault();
            moveFocusIndex(entries.length - 1);
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            const target = entries[base];
            if (target) onSelect(target);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setHoveredIndex(null);
          }
        }}
      >
        {entries.map((entry) => {
          const isCurrent = entry.index === clampedActive;
          const distance = previewIndex === null ? null : Math.abs(entry.index - previewIndex);
          return (
            <button
              key={entry.key}
              id={`rw-minimap-tick-${entry.key}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={isCurrent}
              aria-current={isCurrent ? "true" : undefined}
              aria-label={`Ir para turno ${entry.index + 1}: ${entry.promptPreview}`}
              className={`rw-minimap-tick${isCurrent ? " is-active" : ""}${
                distance === 0 ? " is-focused" : distance === 1 ? " is-near" : ""
              }`}
              onMouseEnter={() => setHoveredIndex(entry.index)}
              onClick={() => onSelect(entry)}
            >
              <span className="rw-minimap-bar" aria-hidden="true" />
            </button>
          );
        })}

        {previewEntry && (
          <div className="rw-minimap-preview" role="tooltip">
            <span className="rw-minimap-preview-index">
              Turno {previewEntry.index + 1} de {entries.length}
            </span>
            <strong className="rw-minimap-preview-prompt">{previewEntry.promptPreview}</strong>
            {previewEntry.replyPreview && (
              <p className="rw-minimap-preview-reply">{previewEntry.replyPreview}</p>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        className="rw-minimap-step rw-minimap-next"
        aria-label="Próximo turno"
        title="Próximo turno"
        disabled={!nextEntry}
        onClick={() => nextEntry && onSelect(nextEntry)}
      >
        <Icon name="chevron" size={12} />
      </button>
    </nav>
  );
}
