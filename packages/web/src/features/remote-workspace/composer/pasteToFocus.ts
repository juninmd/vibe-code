import { type RefObject, useEffect } from "react";
import { isModalOpen, isTerminalTarget, isTypingTarget } from "../commands";

/** Text pasted with no field focused belongs to the composer (T3 Code usePasteToFocusComposer). */
export function pasteTargetsComposer(target: EventTarget | null, text: string): boolean {
  return (
    text.trim() !== "" && !isTypingTarget(target) && !isTerminalTarget(target) && !isModalOpen()
  );
}

/** Appends pasted text to the draft and focuses the field when the paste landed on nothing editable. */
export function usePasteToFocus(
  field: RefObject<HTMLTextAreaElement | null>,
  onText: (text: string) => void
) {
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!field.current || !pasteTargetsComposer(event.target, text)) return;
      event.preventDefault();
      onText(text);
      field.current.focus();
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [field, onText]);
}
