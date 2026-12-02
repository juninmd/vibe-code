import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const cssPath = [
  resolve(process.cwd(), "src/features/remote-workspace/composer/composer-polish.css"),
  resolve(process.cwd(), "packages/web/src/features/remote-workspace/composer/composer-polish.css"),
].find((candidate) => existsSync(candidate));

const css = cssPath ? readFileSync(cssPath, "utf8") : "";

describe("composer-polish.css design-token and readability guards", () => {
  it("uses only --rw-* color tokens with zero loose hex or rgb/hsl literals", () => {
    expect(css.length).toBeGreaterThan(200);
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(stripped).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\s*\(/i);
  });

  it("never sets text below 13px or ad-hoc pixel font sizes", () => {
    const pxSizes = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(pxSizes).toEqual([]);
  });

  it("names transition properties and never uses text-transform: uppercase", () => {
    expect(css).not.toMatch(/transition:\s*all/);
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
  });

  it("adapts the docked effort column cleanly on narrow phone viewports", () => {
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)/);
    expect(css).toMatch(/\.rw-model-columns\s*\{\s*flex-direction:\s*column;/);
  });
});
