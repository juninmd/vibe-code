// Inspired by T3 Code markdownStreamBlocks & MarkdownCodeBlock.logic

// Reference definitions, footnotes, container directives, raw HTML blocks and display math can span blocks.
const DOCUMENT_WIDE_SYNTAX = /^ {0,3}(?:\[[^\]\n]+\]:|<[A-Za-z!?/]|:::|\$\$)|\[\^/m;
// A backtick fence info string cannot contain another backtick, keeping inline code spans out.
const FENCE_OPEN = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;
// Lines that continue a previous block across a blank line (nested list items, indented code, blockquotes).
const BLOCK_CONTINUATION = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|>)/;
// Setext heading underlines depend on the preceding paragraph line.
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * Splits Markdown at top-level blank lines outside code fences so finished blocks
 * stay memoized while new tokens stream into the trailing block.
 * Falls back to a single block when document-wide syntax is detected.
 */
export function splitMarkdownBlocks(text: string): string[] {
  if (!text) return [];
  const normalized = text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
  if (normalized.startsWith("\ufeff") || DOCUMENT_WIDE_SYNTAX.test(normalized)) {
    return [text];
  }
  const blocks: string[] = [];
  let blockStart = 0;
  let lineStart = 0;
  let openFence: string | null = null;
  let fenceIndent = 0;
  let sawBlankLine = false;
  let afterParagraphLine = false;

  for (const line of normalized.split("\n")) {
    const opener = FENCE_OPEN.exec(line)?.[1];
    const mayUnderline = afterParagraphLine;
    afterParagraphLine = false;

    if (openFence !== null) {
      if (/\S/.test(line.slice(0, fenceIndent))) {
        return [text];
      }
      if (
        opener &&
        opener[0] === openFence[0] &&
        opener.length >= openFence.length &&
        line.trim() === opener
      ) {
        openFence = null;
      }
    } else if (line.trim() === "") {
      sawBlankLine = true;
    } else {
      if (mayUnderline && SETEXT_UNDERLINE.test(line)) {
        return [text];
      }
      afterParagraphLine = opener === undefined;
      if (sawBlankLine && lineStart > blockStart && !BLOCK_CONTINUATION.test(line)) {
        blocks.push(normalized.slice(blockStart, lineStart));
        blockStart = lineStart;
      }
      sawBlankLine = false;
      if (opener) {
        openFence = opener;
        fenceIndent = line.indexOf(opener);
      }
    }
    lineStart += line.length + 1;
  }

  blocks.push(normalized.slice(blockStart));
  return blocks;
}

const LANG_CLASS_REGEX = /(?:^|\s)language-([\w+#.-]+)(?::([^\s]+))?/;
const FENCE_TITLE_ATTR = /(?:^|\s)(?:title|file(?:name)?)=(?:"([^"]+)"|'([^']+)'|(\S+))/i;
const FENCE_FILE_TOKEN = /^[\w@][\w@./-]*\.[A-Za-z0-9]+$/;

export interface FenceMeta {
  language: string | null;
  title: string | null;
}

/** Extracts language and optional filename/title from a fenced code block's className and meta string. */
export function parseFenceMeta(className?: string, meta?: string): FenceMeta {
  const langMatch = className ? LANG_CLASS_REGEX.exec(className) : null;
  const language = langMatch?.[1] ?? null;
  let title = langMatch?.[2] ?? null;

  if (!title && meta) {
    const attrMatch = FENCE_TITLE_ATTR.exec(meta);
    const fromAttr = attrMatch?.[1] ?? attrMatch?.[2] ?? attrMatch?.[3] ?? null;
    if (fromAttr) {
      title = fromAttr;
    } else {
      title = meta.split(/\s+/).find((token) => FENCE_FILE_TOKEN.test(token)) ?? null;
    }
  }

  return { language, title };
}

export function isDiffLanguage(language: string | null): boolean {
  if (!language) return false;
  const lower = language.toLowerCase();
  return lower === "diff" || lower === "patch";
}

export type DiffLineKind = "add" | "del" | "hunk" | "context";

export function classifyDiffLine(line: string): DiffLineKind {
  if (line.startsWith("@@") || line.startsWith("+++") || line.startsWith("---")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "context";
}

export type TableCopyFormat = "markdown" | "csv" | "tsv";

function cellText(cell: Element): string {
  return (cell.textContent ?? "").replace(/\s+/g, " ").trim();
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|");
}

/** Serializes an HTML table into Markdown, CSV, or TSV for clipboard export. */
export function serializeTableElement(table: Element, format: TableCopyFormat): string {
  const rows = Array.from(table.querySelectorAll("tr")).map((row) =>
    Array.from(row.querySelectorAll("th,td")).map(cellText)
  );
  if (rows.length === 0) return "";

  if (format === "tsv") {
    return rows.map((cells) => cells.join("\t")).join("\n");
  }
  if (format === "csv") {
    return rows.map((cells) => cells.map(escapeCsvCell).join(",")).join("\n");
  }

  const columnCount = Math.max(...rows.map((cells) => cells.length));
  const padRow = (cells: string[]) =>
    Array.from({ length: columnCount }, (_, index) => escapeMarkdownCell(cells[index] ?? ""));
  const [header, ...body] = rows;
  const headerLine = `| ${padRow(header).join(" | ")} |`;
  const dividerLine = `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`;
  const bodyLines = body.map((cells) => `| ${padRow(cells).join(" | ")} |`);
  return [headerLine, dividerLine, ...bodyLines].join("\n");
}
