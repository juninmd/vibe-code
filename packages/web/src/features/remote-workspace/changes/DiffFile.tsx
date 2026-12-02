// Inspired by T3 Code DiffPanel / AnnotatableCodeView
import { Fragment, useEffect, useMemo, useRef } from "react";
import { noteKey, type ReviewNote } from "./diffNotes";
import { type DiffLine, lineAnchor, type ParsedPatch } from "./diffParse";
import { buildSplitRows } from "./diffSplit";
import { NoteEditor } from "./NoteEditor";

export interface ComposeTarget {
  path: string;
  side: "new" | "old";
  line: number;
  snippet: string;
}

export interface DiffSearchMatch {
  hunkIndex: number;
  lineIndex: number;
}

interface DiffFileProps {
  path: string;
  parsed: ParsedPatch;
  notes: ReviewNote[];
  compose: ComposeTarget | null;
  focusedHunk: number;
  onCompose: (target: ComposeTarget | null) => void;
  onSave: (target: ComposeTarget, text: string) => void;
  onToggleResolved: (id: string) => void;
  onDelete: (id: string) => void;
  layout?: "unified" | "split";
  wordWrap?: boolean;
  searchQuery?: string;
  activeMatch?: DiffSearchMatch | null;
}

const SIGN: Record<DiffLine["kind"], string> = { add: "+", del: "-", ctx: " ", meta: "" };

function renderHighlightedText(text: string, query: string, active: boolean) {
  const display = text || " ";
  const needle = query.trim().toLowerCase();
  if (!needle) return display;
  const haystack = display.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let found = haystack.indexOf(needle, cursor);
  if (found === -1) return display;
  let matchIdx = 0;
  while (found !== -1) {
    if (found > cursor) {
      parts.push(display.slice(cursor, found));
    }
    const end = found + needle.length;
    parts.push(
      <mark
        key={`${found}-${matchIdx}`}
        className={`rw-diff-match-mark${active && matchIdx === 0 ? " is-active" : ""}`}
      >
        {display.slice(found, end)}
      </mark>
    );
    matchIdx += 1;
    cursor = end;
    found = haystack.indexOf(needle, cursor);
  }
  if (cursor < display.length) {
    parts.push(display.slice(cursor));
  }
  return parts;
}

/** One file's hunks, with a "+" on every line to comment and the notes shown under their line. */
export function DiffFile(props: DiffFileProps) {
  const {
    path,
    parsed,
    notes,
    compose,
    focusedHunk,
    layout = "unified",
    wordWrap = false,
    searchQuery = "",
    activeMatch = null,
  } = props;

  const byKey = useMemo(() => {
    const map = new Map<string, ReviewNote[]>();
    for (const note of notes) {
      const key = noteKey(note.path, note.side, note.line);
      map.set(key, [...(map.get(key) ?? []), note]);
    }
    return map;
  }, [notes]);

  const splitHunks = useMemo(
    () => (layout === "split" ? parsed.hunks.map((hunk) => buildSplitRows(hunk)) : []),
    [layout, parsed.hunks]
  );

  const hunkRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeMatchRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    hunkRefs.current[focusedHunk]?.scrollIntoView?.({ block: "nearest" });
  }, [focusedHunk]);

  useEffect(() => {
    if (activeMatch) {
      activeMatchRef.current?.scrollIntoView?.({ block: "center" });
    }
  }, [activeMatch]);

  const renderNotesAndEditor = (line: DiffLine | null) => {
    if (!line) return null;
    const anchor = lineAnchor(line);
    if (!anchor) return null;
    const key = noteKey(path, anchor.side, anchor.no);
    const lineNotes = byKey.get(key) ?? [];
    const composing =
      compose &&
      compose.path === path &&
      compose.side === anchor.side &&
      compose.line === anchor.no;
    if (lineNotes.length === 0 && !composing) return null;
    return (
      <Fragment key={key}>
        {lineNotes.map((note) => (
          <div key={note.id} className={`rw-dl-note ${note.resolved ? "is-resolved" : ""}`}>
            <span className="rw-dl-note-text">{note.text}</span>
            <button type="button" onClick={() => props.onToggleResolved(note.id)}>
              {note.resolved ? "Reabrir" : "Resolver"}
            </button>
            <button type="button" aria-label="Apagar nota" onClick={() => props.onDelete(note.id)}>
              Apagar
            </button>
          </div>
        ))}
        {composing && compose && (
          <NoteEditor
            onSave={(text) => props.onSave(compose, text)}
            onCancel={() => props.onCompose(null)}
          />
        )}
      </Fragment>
    );
  };

  const renderSplitCell = (
    line: DiffLine | null,
    side: "left" | "right",
    isActiveLine: boolean
  ) => {
    if (!line) {
      return <div className="rw-dl-split-cell is-empty" aria-hidden="true" />;
    }
    const anchor = lineAnchor(line);
    const lineNo = side === "left" ? line.oldNo : line.newNo;
    return (
      <div className={`rw-dl-split-cell is-${line.kind}${isActiveLine ? " is-match-active" : ""}`}>
        {anchor && line.kind !== "meta" ? (
          <button
            type="button"
            className="rw-dl-add"
            aria-label={`Comentar a linha ${anchor.no}`}
            title="Comentar esta linha (c)"
            onClick={() =>
              props.onCompose({
                path,
                side: anchor.side,
                line: anchor.no,
                snippet: line.text,
              })
            }
          >
            +
          </button>
        ) : (
          <span className="rw-dl-add" />
        )}
        <span className="rw-dl-no">{lineNo ?? ""}</span>
        <code className="rw-dl-text">
          {SIGN[line.kind]}
          {renderHighlightedText(line.text, searchQuery, isActiveLine)}
        </code>
      </div>
    );
  };

  return (
    <div className={`rw-dl${wordWrap ? " is-wrap" : ""}${layout === "split" ? " is-split" : ""}`}>
      {parsed.hunks.map((hunk, hunkIndex) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: hunks are positional within an immutable patch.
          key={hunkIndex}
          ref={(el) => {
            hunkRefs.current[hunkIndex] = el;
          }}
          className={`rw-dl-hunk ${hunkIndex === focusedHunk ? "is-focus" : ""}`}
        >
          <div className="rw-dl-hunk-head">{hunk.header}</div>
          {layout === "split"
            ? (splitHunks[hunkIndex] ?? []).map((row, rowIndex) => {
                const activeLine =
                  activeMatch && activeMatch.hunkIndex === hunkIndex
                    ? hunk.lines[activeMatch.lineIndex]
                    : null;
                const leftActive = Boolean(activeLine && row.left === activeLine);
                const rightActive = Boolean(activeLine && row.right === activeLine);
                const isRowActive = leftActive || rightActive;
                const leftAnchor = row.left ? lineAnchor(row.left) : null;
                const rightAnchor = row.right ? lineAnchor(row.right) : null;
                const leftKey = leftAnchor ? noteKey(path, leftAnchor.side, leftAnchor.no) : null;
                const rightKey = rightAnchor
                  ? noteKey(path, rightAnchor.side, rightAnchor.no)
                  : null;
                const showRightNotes = rightKey !== null && rightKey !== leftKey;
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: split rows are positional within an immutable hunk.
                    key={rowIndex}
                    ref={isRowActive ? activeMatchRef : undefined}
                    className="rw-dl-split-row"
                  >
                    {renderSplitCell(row.left, "left", leftActive)}
                    {renderSplitCell(row.right, "right", rightActive)}
                    <div className="rw-dl-split-notes">
                      {renderNotesAndEditor(row.left)}
                      {showRightNotes ? renderNotesAndEditor(row.right) : null}
                    </div>
                  </div>
                );
              })
            : hunk.lines.map((line, lineIndex) => {
                const anchor = lineAnchor(line);
                const isActiveLine =
                  activeMatch?.hunkIndex === hunkIndex && activeMatch.lineIndex === lineIndex;
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional within an immutable hunk.
                    key={lineIndex}
                    ref={isActiveLine ? activeMatchRef : undefined}
                  >
                    <div
                      className={`rw-dl-line is-${line.kind}${isActiveLine ? " is-match-active" : ""}`}
                    >
                      {anchor && line.kind !== "meta" ? (
                        <button
                          type="button"
                          className="rw-dl-add"
                          aria-label={`Comentar a linha ${anchor.no}`}
                          title="Comentar esta linha (c)"
                          onClick={() =>
                            props.onCompose({
                              path,
                              side: anchor.side,
                              line: anchor.no,
                              snippet: line.text,
                            })
                          }
                        >
                          +
                        </button>
                      ) : (
                        <span className="rw-dl-add" />
                      )}
                      <span className="rw-dl-no">{line.oldNo ?? ""}</span>
                      <span className="rw-dl-no">{line.newNo ?? ""}</span>
                      <code className="rw-dl-text">
                        {SIGN[line.kind]}
                        {renderHighlightedText(line.text, searchQuery, isActiveLine)}
                      </code>
                    </div>
                    {renderNotesAndEditor(line)}
                  </div>
                );
              })}
        </div>
      ))}
    </div>
  );
}
