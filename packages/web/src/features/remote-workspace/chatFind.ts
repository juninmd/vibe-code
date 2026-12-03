/** In-conversation search: pure range collection and stepping, no React. */

export const FIND_LIMIT = 500;

/**
 * Lowercases `source`, mapping lowered offsets back to `source` offsets. Some characters
 * ("İ") change length when lowered, so raw indices would point past the text node.
 */
export function lowerWithMap(source: string): { text: string; toOriginal: (i: number) => number } {
  const lowered = source.toLowerCase();
  if (lowered.length === source.length) return { text: lowered, toOriginal: (i) => i };
  const starts: number[] = [];
  let text = "";
  for (let i = 0; i < source.length; ) {
    const cp = source.codePointAt(i) ?? 0;
    const char = String.fromCodePoint(cp);
    const piece = char.toLowerCase();
    for (let k = 0; k < piece.length; k++) starts.push(i);
    text += piece;
    i += char.length;
  }
  starts.push(source.length);
  return { text, toOriginal: (i) => starts[Math.min(i, starts.length - 1)] };
}

/** Case-insensitive text matches under `root`, in document order, skipping the find bar itself. */
export function collectMatches(root: HTMLElement, query: string): Range[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest("[data-find-skip]") || !node.nodeValue?.trim()
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node && ranges.length < FIND_LIMIT; node = walker.nextNode()) {
    const { text, toOriginal } = lowerWithMap(node.nodeValue ?? "");
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange();
      range.setStart(node, toOriginal(at));
      range.setEnd(node, toOriginal(at + needle.length));
      ranges.push(range);
      if (ranges.length >= FIND_LIMIT) break;
    }
  }
  return ranges;
}

/** Wraps around both ends; -1 when there is nothing to step through. */
export function stepIndex(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0) return direction === 1 ? 0 : total - 1;
  return (current + direction + total) % total;
}

export function formatFindCount(index: number, total: number, query: string): string {
  if (!query.trim()) return "";
  if (total === 0) return "Nenhum resultado";
  const shown = total >= FIND_LIMIT ? `${FIND_LIMIT}+` : String(total);
  return `${index + 1} de ${shown}`;
}
