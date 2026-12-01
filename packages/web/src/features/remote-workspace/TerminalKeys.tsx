import type { WsClientMessage } from "@vibe-code/shared";

/** Keys a phone keyboard lacks, as the bytes a terminal expects. */
export const TERMINAL_KEYS: { label: string; title: string; input: string }[] = [
  { label: "Esc", title: "Escape", input: "\x1b" },
  { label: "Tab", title: "Tab", input: "\t" },
  { label: "⇧Tab", title: "Shift+Tab", input: "\x1b[Z" },
  { label: "↑", title: "Seta para cima", input: "\x1b[A" },
  { label: "↓", title: "Seta para baixo", input: "\x1b[B" },
  { label: "←", title: "Seta para a esquerda", input: "\x1b[D" },
  { label: "→", title: "Seta para a direita", input: "\x1b[C" },
  { label: "^C", title: "Ctrl+C", input: "\x03" },
  { label: "^D", title: "Ctrl+D", input: "\x04" },
];

/** Auxiliary key row under the terminal; shown on touch screens only (see workspace-mobile.css). */
export function TerminalKeys({
  taskId,
  onSend,
}: {
  taskId: string;
  onSend: (message: WsClientMessage) => void;
}) {
  return (
    <div className="rw-term-keys" role="toolbar" aria-label="Teclas auxiliares do terminal">
      {TERMINAL_KEYS.map((key) => (
        <button
          type="button"
          key={key.label}
          title={key.title}
          aria-label={key.title}
          // Keep the terminal focused so the soft keyboard stays up.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSend({ type: "terminal_input", taskId, input: key.input })}
        >
          {key.label}
        </button>
      ))}
    </div>
  );
}
