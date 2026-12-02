import { describe, expect, it } from "vitest";
import {
  classifyDiffLine,
  isDiffLanguage,
  parseFenceMeta,
  serializeTableElement,
  splitMarkdownBlocks,
} from "./markdownBlocks";

describe("splitMarkdownBlocks", () => {
  it("splits independent paragraphs at blank lines while keeping fenced blocks intact", () => {
    const text = [
      "Primeiro parágrafo.",
      "",
      "```ts",
      "const a = 1;",
      "",
      "const b = 2;",
      "```",
      "",
      "Conclusão final.",
    ].join("\n");
    const blocks = splitMarkdownBlocks(text);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toContain("Primeiro parágrafo.");
    expect(blocks[1]).toContain("const a = 1;\n\nconst b = 2;");
    expect(blocks[2]).toBe("Conclusão final.");
  });

  it("keeps loose list items together across blank lines", () => {
    const text = "- item um\n\n- item dois\n\nParágrafo depois.";
    const blocks = splitMarkdownBlocks(text);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain("- item dois");
    expect(blocks[1]).toBe("Parágrafo depois.");
  });

  it("falls back to a single block when reference link definitions or HTML are present", () => {
    const text = "Veja [docs][1].\n\n[1]: https://example.com";
    expect(splitMarkdownBlocks(text)).toEqual([text]);
  });
});

describe("parseFenceMeta", () => {
  it("extracts language and filename/title from className or meta attributes", () => {
    expect(parseFenceMeta("language-ts", 'title="src/auth.ts"')).toEqual({
      language: "ts",
      title: "src/auth.ts",
    });
    expect(parseFenceMeta("language-tsx", "src/App.tsx")).toEqual({
      language: "tsx",
      title: "src/App.tsx",
    });
    expect(parseFenceMeta("language-ts:packages/web/index.ts")).toEqual({
      language: "ts",
      title: "packages/web/index.ts",
    });
    expect(parseFenceMeta("language-bash")).toEqual({
      language: "bash",
      title: null,
    });
  });
});

describe("diff helpers", () => {
  it("recognizes diff/patch languages and classifies diff lines", () => {
    expect(isDiffLanguage("diff")).toBe(true);
    expect(isDiffLanguage("PATCH")).toBe(true);
    expect(isDiffLanguage("ts")).toBe(false);
    expect(classifyDiffLine("@@ -1,3 +1,4 @@")).toBe("hunk");
    expect(classifyDiffLine("+++ b/file.ts")).toBe("hunk");
    expect(classifyDiffLine("--- a/file.ts")).toBe("hunk");
    expect(classifyDiffLine("+const ok = true;")).toBe("add");
    expect(classifyDiffLine("-const ok = false;")).toBe("del");
    expect(classifyDiffLine(" const same = 1;")).toBe("context");
  });
});

describe("serializeTableElement", () => {
  it("serializes HTML tables as TSV, CSV, and Markdown", () => {
    const table = document.createElement("table");
    table.innerHTML = `
      <thead><tr><th>Nome</th><th>Nota</th></tr></thead>
      <tbody><tr><td>Ana, Silva</td><td>10 | A</td></tr></tbody>
    `;
    expect(serializeTableElement(table, "tsv")).toBe("Nome\tNota\nAna, Silva\t10 | A");
    expect(serializeTableElement(table, "csv")).toBe('Nome,Nota\n"Ana, Silva",10 | A');
    expect(serializeTableElement(table, "markdown")).toBe(
      "| Nome | Nota |\n| --- | --- |\n| Ana, Silva | 10 \\| A |"
    );
  });
});
