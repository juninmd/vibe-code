import { describe, expect, it } from "vitest";
import { keyboardInset } from "./useKeyboardInset";

describe("keyboardInset", () => {
  it("is zero when the visual viewport fills the window", () => {
    expect(keyboardInset(800, { height: 800, offsetTop: 0 })).toBe(0);
  });
  it("ignores a small URL-bar sized gap", () => {
    expect(keyboardInset(800, { height: 740, offsetTop: 0 })).toBe(0);
  });
  it("returns the covered height when a keyboard is open", () => {
    expect(keyboardInset(800, { height: 500, offsetTop: 0 })).toBe(300);
  });
  it("discounts a scrolled visual viewport", () => {
    expect(keyboardInset(800, { height: 500, offsetTop: 100 })).toBe(200);
  });
});
