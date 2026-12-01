export type DiffLineKind = "add" | "del" | "ctx" | "meta";
export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Line number in the old file (del, ctx). */
  oldNo?: number;
  /** Line number in the new file (add, ctx). */
  newNo?: number;
}
export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}
export interface ParsedPatch {
  /** `diff --git`, `index`, `---`, `+++` lines before the first hunk. */
  preamble: string[];
  hunks: DiffHunk[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Splits a unified diff into hunks with old/new line numbers for every line. */
export function parsePatch(patch: string): ParsedPatch {
  const out: ParsedPatch = { preamble: [], hunks: [] };
  let current: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of patch.replace(/\n$/, "").split("\n")) {
    const header = HUNK.exec(raw);
    if (header) {
      current = { header: raw, lines: [] };
      out.hunks.push(current);
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      continue;
    }
    if (!current) {
      if (raw) out.preamble.push(raw);
      continue;
    }
    if (raw.startsWith("+"))
      current.lines.push({ kind: "add", text: raw.slice(1), newNo: newNo++ });
    else if (raw.startsWith("-"))
      current.lines.push({ kind: "del", text: raw.slice(1), oldNo: oldNo++ });
    else if (raw.startsWith("\\")) current.lines.push({ kind: "meta", text: raw });
    else current.lines.push({ kind: "ctx", text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
  }
  return out;
}

/** The line a comment attaches to: the new-file number, or the old one for removed lines. */
export const lineAnchor = (line: DiffLine): { side: "new" | "old"; no: number } | null =>
  line.kind === "del" && line.oldNo !== undefined
    ? { side: "old", no: line.oldNo }
    : line.newNo !== undefined
      ? { side: "new", no: line.newNo }
      : null;
