// Inspired by T3 Code useInlineActionConfirm

import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";

interface ArmedState {
  scopeKey: string;
  action: string;
  element: HTMLElement;
}

/**
 * Two-step inline confirmation for destructive actions.
 * First click arms the button; second click runs `onConfirm`.
 * Automatically disarms after `timeoutMs` (default 3s), on Escape, outside click, blur, or scope change.
 */
export function useInlineConfirm(scopeKey: string, timeoutMs = 3000) {
  const [armed, setArmed] = useState<ArmedState | null>(null);
  const nodeRef = useRef<HTMLElement | null>(null);

  const active = armed?.scopeKey === scopeKey ? armed : null;

  const disarm = useCallback(() => {
    setArmed(null);
  }, []);

  // Reset if scopeKey changes while armed.
  useEffect(() => {
    setArmed((current) => (current && current.scopeKey !== scopeKey ? null : current));
  }, [scopeKey]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    const release = () => setArmed((current) => (current === active ? null : current));

    document.addEventListener(
      "pointerdown",
      (event) => {
        const node = nodeRef.current ?? active.element;
        if (event.target instanceof Node && !node.contains(event.target)) {
          release();
        }
      },
      { capture: true, signal }
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        release();
      },
      { capture: true, signal }
    );
    window.addEventListener("blur", release, { signal });
    const timer = window.setTimeout(release, timeoutMs);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, timeoutMs]);

  const isArmed = (action: string) => active?.action === action;

  const confirmProps = (action: string, onConfirm: () => void) => ({
    ref: (node: HTMLElement | null) => {
      if (active?.action === action) {
        nodeRef.current = node;
      }
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (active?.action === action && active.element === event.currentTarget) {
        setArmed(null);
        onConfirm();
      } else {
        nodeRef.current = event.currentTarget;
        setArmed({ scopeKey, action, element: event.currentTarget });
      }
    },
    onBlur: () => {
      if (active?.action === action) setArmed(null);
    },
  });

  return {
    armed: active?.action ?? null,
    isArmed,
    disarm,
    confirmProps,
  };
}
