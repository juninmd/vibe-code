// Inspired by T3 Code OpenCodeRuntime

import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";

export interface ModelSlug {
  providerID: string;
  modelID: string;
}

export interface CatalogModelEntry {
  readonly variants: ReadonlySet<string>;
  readonly contextLimit?: number;
}

export const CATALOG_LOOKUP_TIMEOUT_MS = 5_000;

function positiveLimit(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function modelKey(model: ModelSlug): string {
  return `${model.providerID}/${model.modelID}`;
}

interface RawCatalogProvider {
  id?: string;
  models?: Record<
    string,
    {
      variants?: Record<string, unknown>;
      limit?: { input?: unknown; context?: unknown };
    }
  >;
}

/**
 * Bounded-timeout cache over `client.provider.list()` storing only per-model variant names
 * and context window size (not the multi-megabyte full catalog). Failed or timed-out lookups
 * are never cached so transient errors recover on the next call.
 */
export class OpenCodeCatalogCache {
  /** `null` means the catalog succeeded and confirmed the model is absent. */
  private readonly entries = new Map<string, CatalogModelEntry | null>();
  private readonly inflight = new Map<string, Promise<CatalogModelEntry | null | undefined>>();

  constructor(private readonly timeoutMs = CATALOG_LOOKUP_TIMEOUT_MS) {}

  /** Synchronous cache read: `CatalogModelEntry`, `null` (confirmed absent), or `undefined` (uncached). */
  peek(model: ModelSlug): CatalogModelEntry | null | undefined {
    return this.entries.get(modelKey(model));
  }

  /**
   * Looks up a model's catalog metadata with a bounded timeout.
   * Returns `CatalogModelEntry` if found, `null` if the catalog succeeded without the model,
   * or `undefined` if the lookup failed, timed out, or was aborted (never cached).
   */
  async lookup(
    client: OpencodeClient,
    model: ModelSlug,
    signal?: AbortSignal
  ): Promise<CatalogModelEntry | null | undefined> {
    const key = modelKey(model);
    if (this.entries.has(key)) return this.entries.get(key);
    const pending = this.inflight.get(key);
    if (pending) return pending;

    const promise = this.fetchModel(client, model, signal).finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  /** Fire-and-forget lookup used off the event stream so slow catalogs never stall streaming. */
  prefetch(client: OpencodeClient, model: ModelSlug, signal?: AbortSignal): void {
    const key = modelKey(model);
    if (this.entries.has(key) || this.inflight.has(key)) return;
    void this.lookup(client, model, signal).catch(() => {});
  }

  private async fetchModel(
    client: OpencodeClient,
    model: ModelSlug,
    signal?: AbortSignal
  ): Promise<CatalogModelEntry | null | undefined> {
    if (signal?.aborted) return undefined;
    if (typeof client.provider?.list !== "function") return undefined;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => abortResolve?.("aborted");
    let abortResolve: ((value: "aborted") => void) | undefined;

    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), this.timeoutMs);
      timer.unref?.();
    });
    const aborted = new Promise<"aborted">((resolve) => {
      abortResolve = resolve;
      signal?.addEventListener("abort", onAbort, { once: true });
    });

    try {
      const request = client.provider.list().catch(() => "error" as const);
      const outcome = await Promise.race([request, timeout, aborted]);
      if (outcome === "timeout" || outcome === "aborted" || outcome === "error") {
        return undefined;
      }
      const response = outcome as { error?: unknown; data?: { all?: RawCatalogProvider[] } };
      if (response.error || !Array.isArray(response.data?.all)) {
        return undefined;
      }

      const raw = response.data.all.find((provider) => provider.id === model.providerID)?.models?.[
        model.modelID
      ];
      const key = modelKey(model);
      if (!raw) {
        this.entries.set(key, null);
        return null;
      }

      const contextLimit = positiveLimit(raw.limit?.input) ?? positiveLimit(raw.limit?.context);
      const entry: CatalogModelEntry = {
        variants: new Set(Object.keys(raw.variants ?? {})),
        ...(contextLimit !== undefined ? { contextLimit } : {}),
      };
      this.entries.set(key, entry);
      return entry;
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

/**
 * Validates a requested `#variant` against the model's catalog entry.
 * Only a confirmed mismatch (catalog entry present and variant absent) drops the variant to
 * `undefined`; failed lookups or unknown models preserve the caller's variant.
 */
export async function resolveServeVariant(
  client: OpencodeClient,
  model: ModelSlug | undefined,
  variant: string | undefined,
  cache: OpenCodeCatalogCache,
  signal?: AbortSignal
): Promise<string | undefined> {
  if (!variant || !model) return variant;
  const entry = await cache.lookup(client, model, signal);
  if (entry && !entry.variants.has(variant)) return undefined;
  return variant;
}
