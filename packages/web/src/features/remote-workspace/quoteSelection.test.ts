import { describe, expect, it } from "vitest";
import { appendQuote, buildQuote } from "./quoteSelection";

describe("buildQuote", () => {
  it("prefixes every line and keeps blank lines inside the quote", () => {
    expect(buildQuote("a\r\n\r\nb")).toBe("> a\n>\n> b\n\n");
  });
  it("returns nothing for whitespace", () => {
    expect(buildQuote("  \n ")).toBe("");
  });
  it("clips very long selections", () => {
    expect(buildQuote("x".repeat(5000)).length).toBeLessThan(4010);
  });
});

describe("appendQuote", () => {
  it("keeps what was typed above the quote", () => {
    expect(appendQuote("ok, mas\n", "> a\n\n")).toBe("ok, mas\n\n> a\n\n");
    expect(appendQuote("", "> a\n\n")).toBe("> a\n\n");
  });
});
