import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NavGroup } from "./NavGroup";

const items = [
  { id: "overview", label: "Todas as sessões", icon: "grid", count: 3 },
  { id: "terminals", label: "Terminais", icon: "terminal" },
] as const;

function setup(current: string) {
  const onSelect = vi.fn();
  render(
    <NavGroup
      label="Sessões e terminais"
      icon="grid"
      items={[...items]}
      current={current}
      onSelect={onSelect}
    />
  );
  return { onSelect, toggle: screen.getByRole("button", { name: "Sessões e terminais" }) };
}

describe("NavGroup", () => {
  it("starts folded when none of its views is shown, saving sidebar space", () => {
    const { toggle } = setup("session");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Terminais" })).toBeNull();
  });

  it("unfolds on click and routes the chosen sub-item", () => {
    const { toggle, onSelect } = setup("session");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Terminais" }));
    expect(onSelect).toHaveBeenCalledWith("terminals");
  });

  it("stays open and marks the current view so the user sees where they are", () => {
    const { toggle } = setup("terminals");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Terminais" }).getAttribute("aria-current")).toBe(
      "page"
    );
  });
});
