import type { RunToolItem } from "@vibe-code/shared";
import { describe, expect, it } from "vitest";
import { latestTodos, todoProgress } from "./todos";

const item = (id: number, input: Record<string, unknown>, kind: RunToolItem["kind"] = "todo") =>
  ({ id, kind, input }) as RunToolItem;

describe("latestTodos", () => {
  it("takes the list of the latest todo call, since each call rewrites it", () => {
    const todos = latestTodos([
      item(1, { todos: [{ content: "A", status: "pending" }] }),
      item(3, { todos: [{ content: "B", status: "completed" }] }),
      item(2, { todos: [{ content: "C", status: "pending" }] }),
    ]);
    expect(todos).toEqual([{ content: "B", status: "completed" }]);
  });

  it("skips a todoread, which carries no list", () => {
    expect(
      latestTodos([item(1, { todos: [{ content: "A", status: "pending" }] }), item(2, {})])
    ).toEqual([{ content: "A", status: "pending" }]);
  });

  it("ignores other tools and malformed lists, and defaults an unknown status to pending", () => {
    expect(latestTodos([item(1, { todos: [{ content: "x" }] }, "command")])).toEqual([]);
    expect(latestTodos([item(1, { todos: "nope" })])).toEqual([]);
    expect(
      latestTodos([
        item(1, { todos: [null, { content: "  " }, { content: "ok", status: "weird" }] }),
      ])
    ).toEqual([{ content: "ok", status: "pending" }]);
  });

  it("is bounded", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ content: `t${i}`, status: "pending" }));
    expect(latestTodos([item(1, { todos: many })])).toHaveLength(50);
  });
});

describe("todoProgress", () => {
  it("counts only completed items as done", () => {
    expect(
      todoProgress([
        { content: "a", status: "completed" },
        { content: "b", status: "in_progress" },
        { content: "c", status: "cancelled" },
      ])
    ).toEqual({ done: 1, total: 3 });
  });
});
