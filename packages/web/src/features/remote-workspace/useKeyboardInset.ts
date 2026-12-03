import { useEffect } from "react";

/** Height covered by the on-screen keyboard, from the visual viewport (0 when it is not open). */
export function keyboardInset(
  layoutHeight: number,
  visual: { height: number; offsetTop: number }
): number {
  const covered = layoutHeight - visual.height - visual.offsetTop;
  // Small gaps are browser chrome (URL bar), not a keyboard.
  return covered > 80 ? Math.round(covered) : 0;
}

/** Publishes `--rw-kb-inset` so the phone layout can lift the composer above the keyboard. */
export function useKeyboardInset(target: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const visual = window.visualViewport;
    const el = target.current;
    if (!visual || !el) return;
    const update = () =>
      el.style.setProperty("--rw-kb-inset", `${keyboardInset(window.innerHeight, visual)}px`);
    update();
    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);
    return () => {
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
      el.style.removeProperty("--rw-kb-inset");
    };
  }, [target]);
}
