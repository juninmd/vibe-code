// Inspired by T3 Code @opencode-ai/sdk SSE patch

export type SseFetchLike = (
  input: string | URL | Request,
  init?: RequestInit & { timeout?: boolean }
) => Promise<Response>;

export interface OpenEventStreamOptions {
  readonly url: string;
  readonly directory?: string;
  readonly authorization?: string;
  /** Event endpoint path; defaults to `/event`. */
  readonly path?: string;
  readonly signal?: AbortSignal;
  readonly fetch?: SseFetchLike;
  readonly lastEventId?: string;
  readonly onRetryDelay?: (delayMs: number) => void;
  readonly onEventId?: (id: string) => void;
}

export interface ParseSseStreamOptions {
  readonly signal?: AbortSignal;
  readonly onRetryDelay?: (delayMs: number) => void;
  readonly onEventId?: (id: string) => void;
}

function parseFrame(
  frame: string,
  options: ParseSseStreamOptions
): { hasData: true; value: unknown } | { hasData: false } {
  const lines = frame.split("\n");
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("data:")) {
      const value = line.charCodeAt(5) === 32 ? line.slice(6) : line.slice(5);
      dataLines.push(value);
    } else if (line.startsWith("id:")) {
      const id = line.charCodeAt(3) === 32 ? line.slice(4) : line.slice(3);
      if (!id.includes("\0")) options.onEventId?.(id);
    } else if (line.startsWith("retry:")) {
      const rawRetry = (line.charCodeAt(6) === 32 ? line.slice(7) : line.slice(6)).trim();
      if (/^\d+$/.test(rawRetry)) {
        const parsed = Number.parseInt(rawRetry, 10);
        if (Number.isSafeInteger(parsed)) options.onRetryDelay?.(parsed);
      }
    }
  }

  if (dataLines.length === 0) return { hasData: false };
  const rawData = dataLines.join("\n");
  try {
    return { hasData: true, value: JSON.parse(rawData) };
  } catch {
    return { hasData: true, value: rawData };
  }
}

/**
 * Linear-time O(n) SSE frame parser.
 * Only scans newly arrived chunks for event boundaries (`\n\n`) and tracks a trailing
 * `\r` across chunk boundaries so large events never trigger quadratic buffer rescans.
 * Aborting cancels the reader with errors caught so no unhandled rejection can escape.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  options: ParseSseStreamOptions = {}
): AsyncGenerator<unknown> {
  const { signal } = options;
  if (signal?.aborted) {
    await body.cancel().catch(() => {});
    return;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let parts: string[] = [];
  let pendingCR: boolean = false;

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    for (;;) {
      if (signal?.aborted) return;
      let readResult: Awaited<ReturnType<typeof reader.read>>;
      try {
        readResult = await reader.read();
      } catch (error) {
        if (signal?.aborted) return;
        throw error;
      }

      const { done, value } = readResult;
      const decoded = done ? decoder.decode() : decoder.decode(value, { stream: true });

      if (done && !decoded && !pendingCR) break;

      // A CR at the end of a chunk may be the first byte of a CRLF pair split across chunks;
      // at EOF it is a standalone line ending.
      let text: string = pendingCR ? `\r${decoded}` : decoded;
      pendingCR = !done && text.endsWith("\r");
      if (pendingCR) text = text.slice(0, -1);

      text = text.replace(/\r\n?/g, "\n");
      if (text) {
        const previous = parts.length > 0 ? (parts[parts.length - 1] ?? "") : "";
        const hasBoundary =
          text.includes("\n\n") || (previous.endsWith("\n") && text.startsWith("\n"));
        parts.push(text);
        if (hasBoundary) {
          const frames = parts.join("").split("\n\n");
          const rest = frames.pop() ?? "";
          parts = rest ? [rest] : [];
          for (const frame of frames) {
            if (signal?.aborted) return;
            const parsed = parseFrame(frame, options);
            if (parsed.hasData) yield parsed.value;
          }
        }
      }

      if (done) break;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
}

/**
 * Opens an SSE subscription to an OpenCode server using linear-time framing and
 * leak-free abort cleanup.
 */
export async function openOpenCodeEventStream(
  options: OpenEventStreamOptions
): Promise<AsyncGenerator<unknown>> {
  const endpoint = new URL(options.url.trim());
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const path = options.path ?? "/event";
  endpoint.pathname = `${basePath}${path.startsWith("/") ? path : `/${path}`}`;
  if (options.directory && !endpoint.searchParams.has("directory")) {
    endpoint.searchParams.set("directory", options.directory);
  }

  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    "Cache-Control": "no-cache",
  };
  if (options.authorization) headers.Authorization = options.authorization;
  if (options.lastEventId !== undefined) headers["Last-Event-ID"] = options.lastEventId;

  const fetchFn = options.fetch ?? globalThis.fetch;
  const init: RequestInit & { timeout?: boolean } = {
    method: "GET",
    headers,
    signal: options.signal,
    // Disable Bun's default idle timeout so long-lived SSE streams stay open.
    timeout: false,
  };

  const response = await fetchFn(endpoint.href, init);
  if (!response.ok) {
    throw new Error(`OpenCode SSE connection failed with HTTP ${response.status}`);
  }
  if (!response.body) {
    throw new Error("OpenCode SSE response had no body");
  }

  return parseSseStream(response.body, {
    signal: options.signal,
    onRetryDelay: options.onRetryDelay,
    onEventId: options.onEventId,
  });
}
