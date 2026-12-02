import { describe, expect, it } from "vitest";
import { enqueue, move, parseQueue, removeAt, toFront } from "./messageQueueState";

const q = enqueue(enqueue(enqueue([], "a", "1"), "b", "2"), "c", "3");
describe("messageQueue", () => {
  it("ignores blanks and keeps order", () => {
    expect(enqueue(q, "  ", "x")).toBe(q);
    expect(q.map((m) => m.text)).toEqual(["a", "b", "c"]);
  });
  it("moves within bounds only", () => {
    expect(move(q, "3", -1).map((m) => m.id)).toEqual(["1", "3", "2"]);
    expect(move(q, "1", -1)).toBe(q);
    expect(move(q, "3", 1)).toBe(q);
  });
  it("sends one now by taking it to the front", () => {
    expect(toFront(q, "3").map((m) => m.id)).toEqual(["3", "1", "2"]);
    expect(removeAt(q, "2").map((m) => m.id)).toEqual(["1", "3"]);
  });
  it("survives corrupt storage", () => {
    expect(parseQueue("{x")).toEqual([]);
    expect(parseQueue('[{"id":"1","text":"a"},{"id":2}]')).toEqual([{ id: "1", text: "a" }]);
  });
});
