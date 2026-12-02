import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "workspace-diff-sidebar.css"), "utf8");

describe("workspace-diff-sidebar.css design rules", () => {
  it("uses only --rw-* tokens and never embeds loose hex, rgb, or hsl colors", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\s*\(/i);
    expect(css).toMatch(/var\(--rw-/);
  });

  it("never sets font sizes below 13px", () => {
    const tinyPx = [...css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+(?:\.\d+)?)px/g)]
      .map((m) => Number(m[1]))
      .filter((px) => px > 0 && px < 13);
    const tinyRem = [...css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+(?:\.\d+)?)rem/g)]
      .map((m) => Number(m[1]))
      .filter((rem) => rem > 0 && rem < 0.8125);
    expect(tinyPx).toEqual([]);
    expect(tinyRem).toEqual([]);
  });

  it("forbids transition: all and text-transform: uppercase", () => {
    expect(css).not.toMatch(/transition:\s*all\b/);
    expect(css).not.toMatch(/text-transform:\s*uppercase\b/);
  });

  it("provides responsive phone rules and 44px coarse pointer targets", () => {
    expect(css).toMatch(/@media\s*\(max-width:\s*767px\)/);
    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)[\s\S]*min-height:\s*44px/);
  });
});
