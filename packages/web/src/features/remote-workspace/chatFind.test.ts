import { describe, expect, it } from "vitest";
import { collectMatches, FIND_LIMIT, formatFindCount, lowerWithMap, stepIndex } from "./chatFind";

describe("stepIndex", () => {
  it("wraps in both directions and reports no hit as -1", () => {
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
});

describe("formatFindCount", () => {
  it("stays silent without a query, says so on a miss, and marks the cap", () => {
    expect(formatFindCount(-1, 0, "  ")).toBe("");
    expect(formatFindCount(-1, 0, "x")).toBe("Nenhum resultado");
    expect(formatFindCount(1, 4, "x")).toBe("2 de 4");
    expect(formatFindCount(0, FIND_LIMIT, "x")).toBe(`1 de ${FIND_LIMIT}+`);
  });
});

describe("collectMatches", () => {
  it("finds case-insensitive hits in order and ignores the find bar", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p>Erro no Build. outro erro</p><div data-find-skip>erro</div>`;
    const hits = collectMatches(root, "ERRO");
    expect(hits.map((range) => range.toString())).toEqual(["Erro", "erro"]);
    expect(collectMatches(root, "  ")).toEqual([]);
  });
});

describe("lowerWithMap", () => {
  it("maps lowered offsets back when lowercasing changes the length", () => {
    const source = "İstanbul teste";
    const { text, toOriginal } = lowerWithMap(source);
    expect(text.length).toBeGreaterThan(source.length);
    const at = text.indexOf("teste");
    expect(source.slice(toOriginal(at), toOriginal(at + 5))).toBe("teste");
  });
});
