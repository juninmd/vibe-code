// Inspired by T3 Code Sidebar.shiftGuard

const DEFAULT_MOVE_DELAY_MS = 500;
const DEFAULT_OWN_INPUT_WINDOW_MS = 500;
const FOLLOW_UP_EVENTS = ["click", "auxclick", "dblclick", "contextmenu"] as const;

export interface SidebarShiftGuardOptions {
  moveDelayMs?: number;
  ownInputWindowMs?: number;
  now?: () => number;
  rowSelector?: string;
}

function isTextEditingKey(event: KeyboardEvent): boolean {
  const target = event.target;
  const editable =
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement);
  return editable && event.key !== "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey;
}

function measureRows(list: HTMLElement, selector: string): Map<HTMLElement, number> {
  const tops = new Map<HTMLElement, number>();
  for (const el of list.querySelectorAll<HTMLElement>(selector)) {
    tops.set(el, el.offsetTop);
  }
  return tops;
}

/**
 * Suppresses pointer clicks for 500ms on rows that shifted position due to a background
 * reorder (such as attention re-sorting when an agent finishes), preventing accidental
 * activation of the wrong session. Keyboard activation (`detail === 0`) is never blocked.
 */
export function createSidebarShiftGuard(list: HTMLElement, options: SidebarShiftGuardOptions = {}) {
  const moveDelayMs = options.moveDelayMs ?? DEFAULT_MOVE_DELAY_MS;
  const ownInputWindowMs = options.ownInputWindowMs ?? DEFAULT_OWN_INPUT_WINDOW_MS;
  const now = options.now ?? (() => performance.now());
  const rowSelector = options.rowSelector ?? "[data-session-row]";
  const view = list.ownerDocument.defaultView;

  let tops = measureRows(list, rowSelector);
  const movedAt = new WeakMap<Element, number>();
  let lastInputAt = Number.NEGATIVE_INFINITY;
  const heldDrops = new Set<number>();
  let pressDropped = false;
  let releasedDrop: number | null = null;

  const findRow = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    const row = target.closest<HTMLElement>(rowSelector);
    return row && list.contains(row) ? row : null;
  };

  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerDown = (event: PointerEvent) => {
    heldDrops.delete(event.pointerId);
    if (releasedDrop === event.pointerId) releasedDrop = null;
    const timestamp = now();
    const row = findRow(event.target);
    const moved = row ? movedAt.get(row) : undefined;
    if (moved !== undefined && timestamp - moved < moveDelayMs) {
      heldDrops.add(event.pointerId);
      pressDropped = true;
      swallow(event);
      return;
    }
    pressDropped = false;
    lastInputAt = timestamp;
  };

  const onPointerUp = (event: PointerEvent) => {
    const dropped = heldDrops.delete(event.pointerId);
    releasedDrop = dropped ? event.pointerId : null;
    pressDropped = dropped;
    if (dropped) {
      if (findRow(event.target)) swallow(event);
      return;
    }
    lastInputAt = now();
  };

  const onPointerCancel = (event: PointerEvent) => {
    heldDrops.delete(event.pointerId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    pressDropped = false;
    if (!isTextEditingKey(event)) lastInputAt = now();
  };

  const onFollowUp = (event: MouseEvent) => {
    if (event.type === "click" && event.detail === 0) return;
    const timestamp = now();
    const row = findRow(event.target);
    const moved = row ? movedAt.get(row) : undefined;
    const droppedFromPointer =
      typeof PointerEvent !== "undefined" && event instanceof PointerEvent && event.pointerId >= 0
        ? heldDrops.has(event.pointerId) || releasedDrop === event.pointerId
        : pressDropped;
    if (row && (droppedFromPointer || (moved !== undefined && timestamp - moved < moveDelayMs))) {
      swallow(event);
    }
  };

  view?.addEventListener("pointerdown", onPointerDown, { capture: true });
  view?.addEventListener("pointerup", onPointerUp, { capture: true });
  view?.addEventListener("pointercancel", onPointerCancel, { capture: true });
  view?.addEventListener("keydown", onKeyDown, { capture: true });
  for (const type of FOLLOW_UP_EVENTS) {
    view?.addEventListener(type, onFollowUp, { capture: true });
  }

  return {
    update() {
      const next = measureRows(list, rowSelector);
      const timestamp = now();
      const ownMove = tops.size === 0 || timestamp - lastInputAt < ownInputWindowMs;
      for (const [row, top] of next) {
        const previous = tops.get(row);
        if (previous === top) continue;
        const height = row.offsetHeight || 32;
        if (previous !== undefined && Math.abs(top - previous) * 2 < height) continue;
        if (ownMove) movedAt.delete(row);
        else movedAt.set(row, timestamp);
      }
      tops = next;
    },
    dispose() {
      view?.removeEventListener("pointerdown", onPointerDown, { capture: true });
      view?.removeEventListener("pointerup", onPointerUp, { capture: true });
      view?.removeEventListener("pointercancel", onPointerCancel, { capture: true });
      view?.removeEventListener("keydown", onKeyDown, { capture: true });
      for (const type of FOLLOW_UP_EVENTS) {
        view?.removeEventListener(type, onFollowUp, { capture: true });
      }
    },
  };
}
