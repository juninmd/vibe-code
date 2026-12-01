import { useEffect, useRef } from "react";
import { noteKey, type ReviewNote } from "./diffNotes";
import { type DiffLine, lineAnchor, type ParsedPatch } from "./diffParse";
import { NoteEditor } from "./NoteEditor";

export interface ComposeTarget {
  path: string;
  side: "new" | "old";
  line: number;
  snippet: string;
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
}

const SIGN: Record<DiffLine["kind"], string> = { add: "+", del: "-", ctx: " ", meta: "" };

/** One file's hunks, with a "+" on every line to comment and the notes shown under their line. */
export function DiffFile(props: DiffFileProps) {
  const { path, parsed, notes, compose, focusedHunk } = props;
  const byKey = new Map<string, ReviewNote[]>();
  for (const note of notes) {
    const key = noteKey(note.path, note.side, note.line);
    byKey.set(key, [...(byKey.get(key) ?? []), note]);
  }
  const hunkRefs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    hunkRefs.current[focusedHunk]?.scrollIntoView?.({ block: "nearest" });
  }, [focusedHunk]);
  return (
    <div className="rw-dl">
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
          {hunk.lines.map((line, lineIndex) => {
            const anchor = lineAnchor(line);
            const key = anchor ? noteKey(path, anchor.side, anchor.no) : "";
            const lineNotes = key ? (byKey.get(key) ?? []) : [];
            const composing =
              anchor &&
              compose &&
              compose.path === path &&
              compose.side === anchor.side &&
              compose.line === anchor.no;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional within an immutable hunk.
              <div key={lineIndex}>
                <div className={`rw-dl-line is-${line.kind}`}>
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
                    {line.text || " "}
                  </code>
                </div>
                {lineNotes.map((note) => (
                  <div key={note.id} className={`rw-dl-note ${note.resolved ? "is-resolved" : ""}`}>
                    <span className="rw-dl-note-text">{note.text}</span>
                    <button type="button" onClick={() => props.onToggleResolved(note.id)}>
                      {note.resolved ? "Reabrir" : "Resolver"}
                    </button>
                    <button
                      type="button"
                      aria-label="Apagar nota"
                      onClick={() => props.onDelete(note.id)}
                    >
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
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
