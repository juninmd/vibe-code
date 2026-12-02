// Command registry and shortcut matching (Inspired by T3 Code CommandPalette.logic / shortcuts/dispatcher).
export type CommandSection = "Ações" | "Navegação" | "Sessões";
const SECTIONS: CommandSection[] = ["Ações", "Navegação", "Sessões"];
export interface Command {
  id: string;
  section: CommandSection;
  title: string;
  /** Extra words that should find the command, e.g. the project name. */
  keywords?: string;
  shortcut?: string;
  /** Demotes an item below primary matches in search results (e.g., the active session). */
  secondary?: boolean;
  run: () => void;
}

/** Shortcuts shown in the palette and handled globally. `mod` is ⌘ on Apple, Ctrl elsewhere. */
export const SHORTCUTS = {
  palette: "mod+k",
  newSession: "mod+shift+o",
  conversation: "alt+1",
  terminal: "alt+2",
  changes: "alt+3",
  context: "mod+.",
  help: "shift+?",
  prevSession: "alt+arrowup",
  nextSession: "alt+arrowdown",
  focusSearch: "mod+shift+f",
  toggleSidebar: "mod+b",
} as const;

const isApple = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function matchShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  shortcut: string,
  apple = isApple()
): boolean {
  const parts = shortcut.toLowerCase().split("+");
  const key = parts[parts.length - 1];
  const wants = new Set(parts.slice(0, -1));
  const mod = apple ? event.metaKey : event.ctrlKey;
  if (wants.has("mod") !== mod) return false;
  if (wants.has("alt") !== event.altKey) return false;
  if (wants.has("shift") !== event.shiftKey) return false;
  // Ctrl on Apple / Meta elsewhere are never part of our shortcuts.
  if (apple ? event.ctrlKey : event.metaKey) return false;
  // Alt changes `key` on macOS (alt+1 → "¡"), so digits match on the physical code.
  if (/^\d$/.test(key)) return event.code === `Digit${key}`;
  return event.key.toLowerCase() === key;
}

const KEY_SYMBOLS: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

export function formatShortcut(shortcut: string, apple = isApple()): string {
  const names: Record<string, string> = apple
    ? { mod: "⌘", shift: "⇧", alt: "⌥" }
    : { mod: "Ctrl", shift: "Shift", alt: "Alt" };
  return shortcut
    .split("+")
    .map((part) => {
      const lower = part.toLowerCase();
      return names[lower] ?? KEY_SYMBOLS[lower] ?? part.toUpperCase();
    })
    .join(apple ? "" : "+");
}

/** True when keys typed should go to a field, not to plain-key shortcuts. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** True when a modal dialog or alertdialog is currently open in the document. */
export function isModalOpen(
  doc: Document | null = typeof document !== "undefined" ? document : null
): boolean {
  if (!doc) return false;
  return (
    doc.querySelector('dialog[open], [role="alertdialog"], [role="dialog"][aria-modal="true"]') !==
    null
  );
}

/** True when focus sits inside a terminal widget that owns keyboard shortcuts. */
export function isTerminalTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest(".xterm, [data-terminal-owner], .rw-live-terminal") !== null;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Every query word must appear; titles that start with the query rank first.
 * Prefixing with `>` restricts results to the "Ações" section.
 * Commands marked `secondary` rank below primary matches of the same match class.
 */
export function filterCommands(commands: Command[], query: string): Command[] {
  const trimmedStart = query.trimStart();
  const actionsOnly = trimmedStart.startsWith(">");
  const rawQuery = actionsOnly ? trimmedStart.slice(1) : query;
  const pool = actionsOnly ? commands.filter((command) => command.section === "Ações") : commands;
  const words = normalize(rawQuery).split(/\s+/).filter(Boolean);
  if (!words.length)
    return pool
      .map((command, index) => ({ command, index }))
      .sort(
        (a, b) =>
          SECTIONS.indexOf(a.command.section) - SECTIONS.indexOf(b.command.section) ||
          Number(Boolean(a.command.secondary)) - Number(Boolean(b.command.secondary)) ||
          a.index - b.index
      )
      .map((hit) => hit.command);
  const q = words.join(" ");
  return pool
    .map((command, index) => {
      const title = normalize(command.title);
      const haystack = `${title} ${normalize(command.keywords ?? "")} ${normalize(command.section)}`;
      if (!words.every((word) => haystack.includes(word))) return null;
      const rank = title.startsWith(q) ? 0 : title.includes(q) ? 1 : 2;
      return { command, rank, index };
    })
    .filter((hit): hit is { command: Command; rank: number; index: number } => hit !== null)
    .sort(
      (a, b) =>
        Number(Boolean(a.command.secondary)) - Number(Boolean(b.command.secondary)) ||
        a.rank - b.rank ||
        a.index - b.index
    )
    .map((hit) => hit.command);
}
