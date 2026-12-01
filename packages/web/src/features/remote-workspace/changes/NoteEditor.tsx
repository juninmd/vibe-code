import { useState } from "react";

/** Enter or Ctrl/Cmd+Enter saves, Shift+Enter breaks the line, Escape cancels. */
export function NoteEditor({
  onSave,
  onCancel,
}: {
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="rw-dl-editor">
      <textarea
        aria-label="Nota de revisão"
        // biome-ignore lint/a11y/noAutofocus: the editor opens because the user asked to comment this line.
        autoFocus
        rows={2}
        value={text}
        placeholder="Comente esta linha para o agente…"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="rw-dl-editor-actions">
        <button type="button" className="rw-dl-primary" disabled={!text.trim()} onClick={save}>
          Salvar nota
        </button>
        <button type="button" onClick={onCancel}>
          Cancelar
        </button>
        <span>Enter salva · Shift+Enter nova linha · Esc cancela</span>
      </div>
    </div>
  );
}
