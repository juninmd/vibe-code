import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "workspace-timeline.css"), "utf8");

describe("workspace-timeline.css design token and readability guards", () => {
  it("reads non-empty CSS and uses only --rw-* color tokens with zero loose hex literals", () => {
    expect(css.length).toBeGreaterThan(200);
    const hexColors = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((match) => match[0]);
    expect(hexColors).toEqual([]);
  });

  it("never sets font sizes below 13px or ad-hoc pixel values", () => {
    const pxFonts = [...css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+(?:\.\d+)?)px/g)].map((m) =>
      Number(m[1])
    );
    expect(pxFonts).toEqual([]);
  });

  it("names transition properties and never uses all-caps micro labels", () => {
    expect(css).not.toMatch(/transition:\s*all|text-transform:\s*uppercase/);
  });

  it("hides the edge turn minimap on narrow phone viewports (<= 768px)", () => {
    expect(css).toMatch(/@media \(max-width: 768px\)\s*\{\s*\.rw-minimap\s*\{\s*display:\s*none;/);
  });
});
