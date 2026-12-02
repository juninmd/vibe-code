import { describe, expect, it } from "vitest";
import {
  applyTriggerReplacement,
  detectComposerTrigger,
  filterTriggerOptions,
  isSameComposerTrigger,
  type TriggerOption,
} from "./composerTrigger";

describe("detectComposerTrigger", () => {
  it("detects / slash skills at start and mid-prompt word boundaries", () => {
    expect(detectComposerTrigger("/rev", 4)).toEqual({
      kind: "slash",
      query: "rev",
      rangeStart: 0,
      rangeEnd: 4,
    });
    expect(detectComposerTrigger("use /plan now", 9)).toEqual({
      kind: "slash",
      query: "plan",
      rangeStart: 4,
      rangeEnd: 9,
    });
  });

  it("ignores filesystem paths containing multiple slashes", () => {
    expect(detectComposerTrigger("edit src/app/main.ts", 20)).toBeNull();
    expect(detectComposerTrigger("/usr/local", 10)).toBeNull();
  });

  it("detects @ mentions at word boundaries and ignores email addresses", () => {
    expect(detectComposerTrigger("check @src/comp", 15)).toEqual({
      kind: "mention",
      query: "src/comp",
      rangeStart: 6,
      rangeEnd: 15,
    });
    expect(detectComposerTrigger("email dev@example.com", 21)).toBeNull();
  });
});

describe("applyTriggerReplacement", () => {
  it("replaces only the trigger token and swallows a duplicate trailing space", () => {
    const text = "inspect @src/a next";
    const trigger = detectComposerTrigger(text, 14);
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(applyTriggerReplacement(text, trigger, "@src/app.ts ")).toEqual({
      text: "inspect @src/app.ts next",
      cursor: 20,
    });
  });

  it("preserves surrounding text when no trailing space exists", () => {
    const text = "run /pl";
    const trigger = detectComposerTrigger(text, 7);
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(applyTriggerReplacement(text, trigger, "/plan ")).toEqual({
      text: "run /plan ",
      cursor: 10,
    });
  });
});

describe("filterTriggerOptions & isSameComposerTrigger", () => {
  const options: TriggerOption[] = [
    { id: "1", kind: "file", label: "src/composer.tsx", insertText: "@src/composer.tsx " },
    { id: "2", kind: "file", label: "composer.json", insertText: "@composer.json " },
    { id: "3", kind: "prompt", label: "Revisão rápida", insertText: "Revise " },
  ];

  it("ranks prefix matches ahead of substring matches and ignores accents", () => {
    expect(filterTriggerOptions(options, "comp").map((o) => o.id)).toEqual(["2", "1"]);
    expect(filterTriggerOptions(options, "revisao").map((o) => o.id)).toEqual(["3"]);
  });

  it("compares triggers by kind and start index", () => {
    const a = detectComposerTrigger("hi @a", 5);
    const b = detectComposerTrigger("hi @abc", 7);
    const c = detectComposerTrigger("hi /a", 5);
    expect(isSameComposerTrigger(a, b)).toBe(true);
    expect(isSameComposerTrigger(a, c)).toBe(false);
  });
});
