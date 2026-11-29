import { describe, expect, it } from "bun:test";
import { BroadcastHub } from "./broadcast";

function listener(hub: BroadcastHub, taskId: string) {
  const sent: Array<Record<string, unknown>> = [];
  const ws = { data: {}, send: (data: string) => sent.push(JSON.parse(data)) };
  const client = hub.addClient(ws as never);
  hub.subscribe(client, taskId);
  return sent;
}

const part = (text: string, done = false) => ({
  partId: "prt_1",
  partType: "text" as const,
  text,
  done,
});

describe("live text", () => {
  it("coalesces a burst of snapshots into the latest one per part", async () => {
    const hub = new BroadcastHub();
    const sent = listener(hub, "t1");
    hub.batchLive("t1", "r1", part("Vou"));
    hub.batchLive("t1", "r1", part("Vou criar"));
    hub.batchLive("t1", "r1", { ...part("Pensando"), partId: "prt_2", partType: "reasoning" });
    expect(sent).toHaveLength(0);
    await Bun.sleep(120);
    expect(sent.map((m) => [m.partId, m.text])).toEqual([
      ["prt_1", "Vou criar"],
      ["prt_2", "Pensando"],
    ]);
    expect(sent[0]).toMatchObject({ type: "agent_live_text", taskId: "t1", runId: "r1" });
  });

  it("sends a finished part at once, without waiting for the window", () => {
    const hub = new BroadcastHub();
    const sent = listener(hub, "t1");
    hub.batchLive("t1", "r1", part("Vou criar."));
    hub.batchLive("t1", "r1", part("Vou criar. Pronto.", true));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ text: "Vou criar. Pronto.", done: true });
  });

  it("only reaches clients subscribed to the task", async () => {
    const hub = new BroadcastHub();
    const other = listener(hub, "t2");
    hub.batchLive("t1", "r1", part("x", true));
    await Bun.sleep(80);
    expect(other).toHaveLength(0);
  });
});
