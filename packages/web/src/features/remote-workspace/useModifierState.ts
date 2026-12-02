// Inspired by T3 Code shortcutModifierState

import { useSyncExternalStore } from "react";
import { isTypingTarget } from "./commands";

export interface ModifierState {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const EMPTY_STATE: ModifierState = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

function sameState(a: ModifierState, b: ModifierState): boolean {
  return (
    a.altKey === b.altKey &&
    a.ctrlKey === b.ctrlKey &&
    a.metaKey === b.metaKey &&
    a.shiftKey === b.shiftKey
  );
}

function normalizeModifierKey(key: string): keyof ModifierState | null {
  switch (key) {
    case "Alt":
    case "Option":
      return "altKey";
    case "Control":
      return "ctrlKey";
    case "Meta":
    case "OS":
    case "Command":
      return "metaKey";
    case "Shift":
      return "shiftKey";
    default:
      return null;
  }
}

export function modifierStateAfterEvent(
  current: ModifierState,
  event: Pick<KeyboardEvent, "type" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">
): ModifierState {
  const mod = normalizeModifierKey(event.key);
  const next: ModifierState = mod
    ? { ...current, [mod]: event.type === "keydown" }
    : {
        altKey: current.altKey && event.altKey,
        ctrlKey: current.ctrlKey && event.ctrlKey,
        metaKey: current.metaKey && event.metaKey,
        shiftKey: current.shiftKey && event.shiftKey,
      };
  return sameState(current, next) ? current : next;
}

function createModifierStore(ignoreEditable: boolean) {
  let state = EMPTY_STATE;
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;

  const setState = (next: ModifierState) => {
    if (sameState(state, next)) return;
    state = next;
    for (const listener of listeners) listener();
  };

  const reset = () => setState(EMPTY_STATE);

  const onKey = (event: KeyboardEvent) => {
    if (ignoreEditable && isTypingTarget(event.target)) {
      reset();
      return;
    }
    setState(modifierStateAfterEvent(state, event));
  };

  const onFocusIn = (event: FocusEvent) => {
    if (ignoreEditable && isTypingTarget(event.target)) reset();
  };

  const start = () => {
    if (typeof window === "undefined") return () => {};
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("paste", reset, true);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("paste", reset, true);
      window.removeEventListener("blur", reset);
      state = EMPTY_STATE;
    };
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      stop ??= start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stop?.();
          stop = null;
        }
      };
    },
    getSnapshot: () => state,
  };
}

const allStore = createModifierStore(false);
const nonEditableStore = createModifierStore(true);

/** Tracks held modifier keys (Alt/Ctrl/Meta/Shift) for subtle shortcut jump hints. */
export function useModifierState(ignoreEditable = true): ModifierState {
  const store = ignoreEditable ? nonEditableStore : allStore;
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY_STATE);
}
