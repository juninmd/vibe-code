import { describe, expect, it } from "vitest";
import { pasteTargetsComposer } from "./pasteToFocus";

describe("pasteTargetsComposer", () => {
  it("takes text pasted on the page body", () => {
    expect(pasteTargetsComposer(document.body, "hello")).toBe(true);
  });
  it("leaves fields alone so a paste in a search box stays there", () => {
    expect(pasteTargetsComposer(document.createElement("input"), "hello")).toBe(false);
  });
  it("ignores empty clipboard text", () => {
    expect(pasteTargetsComposer(document.body, "  ")).toBe(false);
  });
});
