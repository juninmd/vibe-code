import { useCallback, useState } from "react";

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 260;
const KEY = "rw.sidebarWidth";

export const clampSidebar = (value: number) =>
  Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value)));

export function readSidebarWidth(): number | null {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return saved > 0 ? clampSidebar(saved) : null;
  } catch {
    return null;
  }
}

/** Sidebar width the person chose (null = the stylesheet default), kept in this browser. */
export function useSidebarWidth() {
  const [width, setWidthState] = useState<number | null>(readSidebarWidth);
  const setWidth = useCallback((next: number | null) => {
    setWidthState(next === null ? null : clampSidebar(next));
    try {
      if (next === null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(clampSidebar(next)));
    } catch {
      // The width then only lasts until the page closes.
    }
  }, []);
  return { width, setWidth };
}

/** Drag handle on the sidebar edge: pointer, arrow keys (Home/double-click reset). Desktop only. */
export function SidebarResizer({
  width,
  onChange,
}: {
  width: number;
  onChange: (next: number | null) => void;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a splitter
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura da barra lateral"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      tabIndex={0}
      className={`rw-sidebar-resizer ${dragging ? "is-dragging" : ""}`}
      title="Arraste para ajustar. Duplo clique restaura."
      onDoubleClick={() => onChange(null)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!dragging) return;
        const left = event.currentTarget.parentElement?.getBoundingClientRect().left ?? 0;
        onChange(event.clientX - left);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 48 : 16;
        if (event.key === "ArrowLeft") onChange(width - step);
        else if (event.key === "ArrowRight") onChange(width + step);
        else if (event.key === "Home") onChange(null);
        else return;
        event.preventDefault();
      }}
    />
  );
}
