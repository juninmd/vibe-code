import { afterEach, describe, expect, it, vi } from "vitest";
import { createSidebarShiftGuard } from "./sidebarShiftGuard";

function createRow(id: string, top: number, height = 36) {
  const row = document.createElement("div");
  row.dataset.sessionRow = id;
  let currentTop = top;
  Object.defineProperty(row, "offsetTop", {
    configurable: true,
    get: () => currentTop,
  });
  Object.defineProperty(row, "offsetHeight", {
    configurable: true,
    get: () => height,
  });
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = id;
  row.appendChild(btn);
  return {
    row,
    btn,
    setTop(next: number) {
      currentTop = next;
    },
  };
}

describe("createSidebarShiftGuard", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("swallows pointer clicks within 500ms of a background shift and allows them after", () => {
    let time = 1000;
    const list = document.createElement("div");
    const a = createRow("a", 0);
    const b = createRow("b", 40);
    list.append(a.row, b.row);
    document.body.append(list);

    const onClick = vi.fn();
    b.btn.addEventListener("click", onClick);

    const guard = createSidebarShiftGuard(list, { now: () => time });

    // Background shift moves row b from 40 -> 0
    time = 2000;
    b.setTop(0);
    guard.update();

    // Pointer click 100ms later is swallowed
    time = 2100;
    b.btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(onClick).not.toHaveBeenCalled();

    // Keyboard activation (detail === 0) is never blocked
    b.btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
    expect(onClick).toHaveBeenCalledTimes(1);

    // After 500ms window passes, pointer click succeeds
    time = 2600;
    b.btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(onClick).toHaveBeenCalledTimes(2);

    guard.dispose();
  });

  it("does not block rows moved by the user's own recent input", () => {
    let time = 1000;
    const list = document.createElement("div");
    const a = createRow("a", 0);
    const b = createRow("b", 40);
    list.append(a.row, b.row);
    document.body.append(list);

    const onClick = vi.fn();
    b.btn.addEventListener("click", onClick);

    const guard = createSidebarShiftGuard(list, { now: () => time });

    // User presses a non-editing key, then row moves within ownInputWindowMs
    time = 2000;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    time = 2100;
    b.setTop(0);
    guard.update();

    time = 2200;
    b.btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(onClick).toHaveBeenCalledTimes(1);

    guard.dispose();
  });
});
