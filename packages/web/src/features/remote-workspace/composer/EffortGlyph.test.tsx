import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  EffortGlyph,
  effortBarHeights,
  formatEffortLabel,
  orderEffortLevels,
  resolveEffortGlyph,
} from "./EffortGlyph";

describe("orderEffortLevels", () => {
  it("orders known effort levels ascending even when CLI lists them descending", () => {
    expect(orderEffortLevels(["high", "low", "medium"])).toEqual(["low", "medium", "high"]);
    expect(orderEffortLevels(["high", "medium", "off"])).toEqual(["off", "medium", "high"]);
  });

  it("deduplicates and preserves unknown CLI order", () => {
    expect(orderEffortLevels(["alpha", "beta", "alpha"])).toEqual(["alpha", "beta"]);
  });
});

describe("resolveEffortGlyph", () => {
  it("returns null when no effort is selected", () => {
    expect(resolveEffortGlyph(["low", "medium", "high"], "")).toBeNull();
    expect(resolveEffortGlyph(["low", "medium", "high"], undefined)).toBeNull();
  });

  it("maps standard levels to rising bar counts and supports off as 0 filled", () => {
    expect(resolveEffortGlyph(["low", "medium", "high"], "low")).toEqual({
      count: 3,
      filled: 1,
      label: "Low",
      special: null,
    });
    expect(resolveEffortGlyph(["low", "medium", "high"], "high")).toEqual({
      count: 3,
      filled: 3,
      label: "High",
      special: null,
    });
    expect(resolveEffortGlyph(["off", "low", "high"], "off")).toEqual({
      count: 2,
      filled: 0,
      label: "Off",
      special: null,
    });
  });

  it("keeps named levels like max and ultra as text labels", () => {
    expect(resolveEffortGlyph(["low", "high", "max"], "max")).toEqual({
      count: 2,
      filled: 2,
      label: "Max",
      special: "Max",
    });
    expect(formatEffortLabel("xhigh")).toBe("XHigh");
  });
});

describe("EffortGlyph", () => {
  it("renders sharp integer-pixel rising bars with active opacity", () => {
    expect(effortBarHeights(3, 12)).toEqual([6, 9, 12]);
    const { container } = render(<EffortGlyph count={3} filled={2} />);
    const svg = container.querySelector("svg[data-effort-glyph='true']");
    expect(svg).toBeTruthy();
    const rects = container.querySelectorAll("rect");
    expect(rects).toHaveLength(3);
    expect(rects[0]).toHaveAttribute("opacity", "1");
    expect(rects[1]).toHaveAttribute("opacity", "1");
    expect(rects[2]).toHaveAttribute("opacity", "0.35");
  });
});
