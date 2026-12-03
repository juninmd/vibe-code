import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clampSidebar, readSidebarWidth, SidebarResizer } from "./SidebarResizer";

describe("SidebarResizer", () => {
  beforeEach(() => localStorage.clear());

  it("clamps so the sidebar can neither vanish nor swallow the conversation", () => {
    expect(clampSidebar(50)).toBe(200);
    expect(clampSidebar(900)).toBe(420);
    expect(clampSidebar(300.4)).toBe(300);
  });

  it("ignores a corrupt saved width", () => {
    localStorage.setItem("rw.sidebarWidth", "abc");
    expect(readSidebarWidth()).toBeNull();
    localStorage.setItem("rw.sidebarWidth", "5000");
    expect(readSidebarWidth()).toBe(420);
  });

  it("resizes from the keyboard and resets with Home", () => {
    const onChange = vi.fn();
    render(<SidebarResizer width={260} onChange={onChange} />);
    const handle = screen.getByRole("separator", { name: "Largura da barra lateral" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith(276);
    fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(212);
    fireEvent.keyDown(handle, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
