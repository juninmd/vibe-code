import type { WsServerMessage } from "@vibe-code/shared";
import { describe, expect, it } from "vitest";
import { applyLiveText, type LivePart, withLiveParts } from "./liveText";
import type { Message } from "./model";

const live = (partId: string, text: string, over: Partial<WsServerMessage> = {}) =>
  ({
    type: "agent_live_text",
    taskId: "t1",
    runId: "r1",
    partId,
    partType: "text",
    text,
    done: false,
    ...over,
  }) as WsServerMessage;

const reply = (text: string): Message => ({ id: "m1", role: "assistant", text });

describe("applyLiveText", () => {
  it("replaces a part with its latest snapshot", () => {
    let parts: ReadonlyMap<string, LivePart> = new Map();
    parts = applyLiveText(parts, live("p1", "Vou"), "t1");
    parts = applyLiveText(parts, live("p1", "Vou criar"), "t1");
    expect([...parts.values()].map((part) => part.text)).toEqual(["Vou criar"]);
  });

  it("ignores other tasks and other message types", () => {
    const empty = new Map<string, LivePart>();
    expect(applyLiveText(empty, live("p1", "x", { taskId: "t2" } as never), "t1")).toBe(empty);
    expect(applyLiveText(empty, { type: "run_status" } as WsServerMessage, "t1")).toBe(empty);
  });

  it("keeps a bounded number of parts, dropping the oldest", () => {
    let parts: ReadonlyMap<string, LivePart> = new Map();
    for (let i = 0; i < 40; i++) parts = applyLiveText(parts, live(`p${i}`, `t${i}`), "t1");
    expect(parts.size).toBe(24);
    expect(parts.has("p0")).toBe(false);
    expect(parts.has("p39")).toBe(true);
  });
});

describe("withLiveParts", () => {
  const parts = (...msgs: WsServerMessage[]) =>
    msgs.reduce(
      (acc, msg) => applyLiveText(acc, msg, "t1"),
      new Map() as ReadonlyMap<string, LivePart>
    );

  it("appends a streaming reply while the session works", () => {
    const out = withLiveParts([reply("Antes")], parts(live("p1", "Vou")), true);
    expect(out.map((message) => message.text)).toEqual(["Antes", "Vou"]);
    expect(out[1]).toMatchObject({ id: "live-p1", role: "assistant", runId: "r1" });
  });

  it("drops an unfinished part once the session stopped working", () => {
    const base = [reply("Antes")];
    expect(withLiveParts(base, parts(live("p1", "Vou")), false)).toBe(base);
  });

  it("keeps a finished reply after the session stops, until the log has it", () => {
    const done = parts(live("p1", "Pronto, criei.", { done: true }));
    expect(withLiveParts([reply("Antes")], done, false)).toHaveLength(2);
    expect(withLiveParts([reply("Pronto, criei.")], done, false)).toHaveLength(1);
  });

  it("matches only the current turn, so an earlier identical reply does not hide it", () => {
    const user: Message = { id: "u2", role: "user", text: "de novo" };
    const done = parts(live("p1", "Pronto.", { done: true }));
    expect(withLiveParts([reply("Pronto."), user], done, true)).toHaveLength(3);
  });

  it("drops a finished reply once the log carries its text, so it is not shown twice", () => {
    const done = parts(live("p1", "Vou  criar.", { done: true }));
    expect(withLiveParts([reply("Vou criar.")], done, true)).toHaveLength(1);
    expect(withLiveParts([reply("Outra coisa")], done, true)).toHaveLength(2);
  });

  it("does not hide a short partial because an earlier reply contains it", () => {
    const out = withLiveParts([reply("Vou criar o arquivo")], parts(live("p1", "Vou")), true);
    expect(out).toHaveLength(2);
  });

  it("shows reasoning muted while it streams and drops it when it ends", () => {
    const streaming = parts(live("r1", "Pensando", { partType: "reasoning" } as never));
    expect(withLiveParts([], streaming, true)[0]).toMatchObject({ reasoning: true });
    const ended = parts(live("r1", "Pensei", { partType: "reasoning", done: true } as never));
    expect(withLiveParts([], ended, true)).toEqual([]);
  });
});
