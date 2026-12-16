import { describe, expect, it } from "vitest";
import surfacesCss from "./surfaces/surfaces.css?raw";
import css from "./workspace.css?raw";
import consoleCss from "./workspace-console.css?raw";
import mobileCss from "./workspace-mobile.css?raw";

describe("workspace.css readability guards", () => {
  it("never sets text below 13px, the floor the design skill sets for anything on screen", () => {
    const tiny = [...css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+(?:\.\d+)?)px/g)]
      .map((m) => Number(m[1]))
      .filter((px) => px > 0 && px < 13);
    expect(tiny).toEqual([]);
  });

  it("keeps the sidebar, queue, diff and board sheets at the same 13px floor", () => {
    for (const sheet of [consoleCss, surfacesCss]) {
      const tiny = [...sheet.matchAll(/font(?:-size)?:\s*(\d*\.?\d+)(px|rem)/g)]
        .map((m) => Number(m[1]) * (m[2] === "rem" ? 16 : 1))
        .filter((px) => px > 0 && px < 13);
      expect(tiny).toEqual([]);
      expect(sheet).not.toMatch(/text-transform: uppercase|!important/);
    }
  });

  it("sizes body text from the three-step scale instead of ad hoc pixel values", () => {
    expect(css).toMatch(/--rw-text-sm: 0\.8125rem;/);
    // The wordmark and the agent glyph are exempt; 16px is the iOS no-zoom floor for fields.
    const adHoc = css
      .split("\n")
      .filter((line) => !/\.rw-(brand|agent-mark)/.test(line))
      .flatMap((line) => [...line.matchAll(/font-size: (\d+(?:\.\d+)?)px/g)])
      .map((m) => Number(m[1]))
      .filter((px) => px !== 16);
    expect(adHoc).toEqual([]);
  });

  it("names transition properties and never uses all-caps micro labels", () => {
    expect(css).not.toMatch(/transition: all|text-transform: uppercase/);
  });

  it("keeps form fields at 16px on phones so iOS does not zoom the layout on focus", () => {
    expect(css).toMatch(
      /@media \(max-width: 767px\), \(pointer: coarse\) \{\s*\.rw-root :is\(input, select, textarea\)[^{]*\{ font-size: 16px; \}/
    );
  });

  it("keeps phone controls finger-sized and the session tabs on one row", () => {
    expect(mobileCss).toMatch(
      /@media \(pointer: coarse\) \{[^}]*\.rw-management-nav button[^}]*min-height: 44px/
    );
    expect(mobileCss).toMatch(
      /@media \(max-width: 480px\) \{[^@]*\.rw-tabs button > svg \{ display: none; \}/
    );
  });

  it("folds harness, model and permission behind one chip on phones", () => {
    expect(mobileCss).toMatch(/\.rw-composer-settings:not\(\.is-open\) \{ display: none; \}/);
  });
});
