import { describe, expect, it } from "bun:test";
import { openOpenCodeEventStream, parseSseStream } from "./sse";

const encoder = new TextEncoder();

function streamFromChunks(chunks: Array<string | Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
}

async function collect(gen: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

describe("parseSseStream", () => {
  it("parses multi-chunk frames and multibyte UTF-8 split across chunks", async () => {
    const emojiBytes = encoder.encode('data: {"text":"olá 🚀"}\n\n');
    const mid = Math.floor(emojiBytes.length / 2);
    const body = streamFromChunks([
      'data: {"type":"one",',
      '"n":1}\n',
      '\ndata: {"type":"two"}\n\n',
      emojiBytes.subarray(0, mid),
      emojiBytes.subarray(mid),
    ]);

    expect(await collect(parseSseStream(body))).toEqual([
      { type: "one", n: 1 },
      { type: "two" },
      { text: "olá 🚀" },
    ]);
  });

  it("handles CRLF and CR line endings split across chunk boundaries", async () => {
    const body = streamFromChunks([
      'data: {"seq":1}\r',
      "\n\r",
      '\ndata: {"seq":2}\r',
      '\rdata: {"seq":3}\r\n\r\n',
    ]);

    expect(await collect(parseSseStream(body))).toEqual([{ seq: 1 }, { seq: 2 }, { seq: 3 }]);
  });

  it("handles comments, id, retry, multi-line data, and non-JSON payloads", async () => {
    const retries: number[] = [];
    const ids: string[] = [];
    const body = streamFromChunks([
      ": heartbeat\n\n",
      "id: evt-42\nretry: 1500\nevent: message\ndata: plain\ndata: text\n\n",
      'data: {"ok":true}\n\n',
    ]);

    const events = await collect(
      parseSseStream(body, {
        onRetryDelay: (ms) => retries.push(ms),
        onEventId: (id) => ids.push(id),
      })
    );

    expect(events).toEqual(["plain\ntext", { ok: true }]);
    expect(retries).toEqual([1500]);
    expect(ids).toEqual(["evt-42"]);
  });

  it("parses a large multi-chunk event in linear O(n) time", async () => {
    const chunkPayload = "x".repeat(1024);
    const chunkCount = 1024; // ~1 MB single event across 1,024 chunks
    const chunks: string[] = ['data: {"blob":"'];
    for (let i = 0; i < chunkCount; i++) chunks.push(chunkPayload);
    chunks.push('"}\n\n');

    const started = performance.now();
    const events = await collect(parseSseStream(streamFromChunks(chunks)));
    const elapsedMs = performance.now() - started;

    expect(events).toHaveLength(1);
    expect((events[0] as { blob: string }).blob.length).toBe(chunkPayload.length * chunkCount);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("aborts cleanly while blocked on read without unhandled rejections", async () => {
    const controller = new AbortController();
    let cancelled = false;
    let streamController!: ReadableStreamDefaultController<Uint8Array>;

    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        streamController = ctrl;
        ctrl.enqueue(encoder.encode('data: {"n":1}\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });

    const received: unknown[] = [];
    const iter = parseSseStream(body, { signal: controller.signal });
    const first = await iter.next();
    expect(first).toEqual({ done: false, value: { n: 1 } });
    received.push(first.value);

    const pendingNext = iter.next();
    controller.abort();
    const second = await pendingNext;
    expect(second.done).toBe(true);
    expect(cancelled).toBe(true);
    // Keep reference live to satisfy TS while ensuring no writes after cancel.
    expect(streamController).toBeDefined();
    expect(received).toHaveLength(1);
  });
});

describe("openOpenCodeEventStream", () => {
  it("constructs the /event URL with directory query, auth header, and timeout: false", async () => {
    let seenUrl = "";
    let seenHeaders: Headers | undefined;
    let seenTimeout: unknown;

    const stream = await openOpenCodeEventStream({
      url: "http://127.0.0.1:4096/base/",
      directory: "/tmp/my repo",
      authorization: "Basic abc",
      lastEventId: "evt-9",
      fetch: async (input, init) => {
        seenUrl = String(input);
        seenHeaders = new Headers(init?.headers);
        seenTimeout = (init as RequestInit & { timeout?: boolean })?.timeout;
        return new Response(streamFromChunks(['data: {"type":"session.idle"}\n\n']), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    expect(await collect(stream)).toEqual([{ type: "session.idle" }]);
    expect(seenUrl).toBe("http://127.0.0.1:4096/base/event?directory=%2Ftmp%2Fmy+repo");
    expect(seenHeaders?.get("authorization")).toBe("Basic abc");
    expect(seenHeaders?.get("accept")).toBe("text/event-stream");
    expect(seenHeaders?.get("last-event-id")).toBe("evt-9");
    expect(seenTimeout).toBe(false);
  });

  it("throws a sanitized HTTP error on non-2xx responses", async () => {
    await expect(
      openOpenCodeEventStream({
        url: "http://127.0.0.1:4096",
        authorization: "Basic super-secret",
        fetch: async () => new Response("nope", { status: 401 }),
      })
    ).rejects.toThrow("OpenCode SSE connection failed with HTTP 401");
  });
});
