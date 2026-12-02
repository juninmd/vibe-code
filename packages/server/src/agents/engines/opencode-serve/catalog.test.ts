import { describe, expect, it } from "bun:test";
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import { OpenCodeCatalogCache, resolveServeVariant } from "./catalog";

function clientWith(list: () => Promise<unknown>): { client: OpencodeClient; calls: () => number } {
  let count = 0;
  const client = {
    provider: {
      list: async () => {
        count++;
        return list();
      },
    },
  } as unknown as OpencodeClient;
  return { client, calls: () => count };
}

describe("OpenCodeCatalogCache", () => {
  it("caches per-model variants and prefers limit.input over limit.context", async () => {
    const { client, calls } = clientWith(async () => ({
      data: {
        all: [
          {
            id: "anthropic",
            models: {
              "claude-sonnet": {
                variants: { low: {}, high: {} },
                limit: { input: 180_000, context: 200_000 },
              },
              "claude-haiku": {
                limit: { context: 128_000 },
              },
            },
          },
        ],
      },
    }));
    const cache = new OpenCodeCatalogCache();
    const sonnet = await cache.lookup(client, {
      providerID: "anthropic",
      modelID: "claude-sonnet",
    });
    expect(sonnet?.contextLimit).toBe(180_000);
    expect([...(sonnet?.variants ?? [])]).toEqual(["low", "high"]);

    // Subsequent lookup hits cache without calling provider.list again.
    const cached = await cache.lookup(client, {
      providerID: "anthropic",
      modelID: "claude-sonnet",
    });
    expect(cached).toBe(sonnet);
    expect(calls()).toBe(1);

    // Falls back to limit.context when limit.input is absent.
    const haiku = await cache.lookup(client, { providerID: "anthropic", modelID: "claude-haiku" });
    expect(haiku?.contextLimit).toBe(128_000);
    expect(haiku?.variants.size).toBe(0);
    expect(calls()).toBe(2);
  });

  it("never caches failed or timed-out lookups so transient failures recover", async () => {
    let attempt = 0;
    const { client, calls } = clientWith(async () => {
      attempt++;
      if (attempt === 1) throw new Error("temporary failure");
      if (attempt === 2) return { error: { name: "ServerError" } };
      if (attempt === 3) return await new Promise(() => {});
      return {
        data: {
          all: [
            {
              id: "openai",
              models: { "gpt-5": { variants: { medium: {} }, limit: { context: 256_000 } } },
            },
          ],
        },
      };
    });

    const cache = new OpenCodeCatalogCache(15);
    const model = { providerID: "openai", modelID: "gpt-5" };

    expect(await cache.lookup(client, model)).toBeUndefined();
    expect(cache.peek(model)).toBeUndefined();

    expect(await cache.lookup(client, model)).toBeUndefined();
    expect(cache.peek(model)).toBeUndefined();

    expect(await cache.lookup(client, model)).toBeUndefined();
    expect(cache.peek(model)).toBeUndefined();

    const recovered = await cache.lookup(client, model);
    expect(recovered?.contextLimit).toBe(256_000);
    expect(recovered?.variants.has("medium")).toBe(true);
    expect(calls()).toBe(4);
  });

  it("caches confirmed absence as null without re-fetching", async () => {
    const { client, calls } = clientWith(async () => ({ data: { all: [] } }));
    const cache = new OpenCodeCatalogCache();
    const model = { providerID: "custom", modelID: "missing" };
    expect(await cache.lookup(client, model)).toBeNull();
    expect(cache.peek(model)).toBeNull();
    expect(await cache.lookup(client, model)).toBeNull();
    expect(calls()).toBe(1);
  });

  it("coalesces concurrent lookups for the same model", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client, calls } = clientWith(async () => {
      await gate;
      return {
        data: {
          all: [{ id: "openai", models: { o3: { limit: { context: 100_000 } } } }],
        },
      };
    });

    const cache = new OpenCodeCatalogCache();
    const model = { providerID: "openai", modelID: "o3" };
    const p1 = cache.lookup(client, model);
    const p2 = cache.lookup(client, model);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.contextLimit).toBe(100_000);
    expect(r2).toBe(r1);
    expect(calls()).toBe(1);
  });
});

describe("resolveServeVariant", () => {
  it("strips a variant when the model catalog confirms it is unsupported", async () => {
    const { client } = clientWith(async () => ({
      data: {
        all: [
          {
            id: "anthropic",
            models: {
              sonnet: { variants: { low: {}, high: {} } },
              plain: {},
            },
          },
        ],
      },
    }));
    const cache = new OpenCodeCatalogCache();
    expect(
      await resolveServeVariant(
        client,
        { providerID: "anthropic", modelID: "sonnet" },
        "high",
        cache
      )
    ).toBe("high");
    expect(
      await resolveServeVariant(
        client,
        { providerID: "anthropic", modelID: "sonnet" },
        "xhigh",
        cache
      )
    ).toBeUndefined();
    expect(
      await resolveServeVariant(
        client,
        { providerID: "anthropic", modelID: "plain" },
        "high",
        cache
      )
    ).toBeUndefined();
  });

  it("preserves the variant when lookup fails or model is absent from catalog", async () => {
    const failing = clientWith(async () => {
      throw new Error("offline");
    });
    const cache = new OpenCodeCatalogCache();
    expect(
      await resolveServeVariant(
        failing.client,
        { providerID: "openai", modelID: "gpt-5" },
        "high",
        cache
      )
    ).toBe("high");

    const unknown = clientWith(async () => ({ data: { all: [] } }));
    expect(
      await resolveServeVariant(
        unknown.client,
        { providerID: "custom", modelID: "alias" },
        "medium",
        cache
      )
    ).toBe("medium");
  });

  it("does not query provider.list when no variant or no model is given", async () => {
    const { client, calls } = clientWith(async () => ({ data: { all: [] } }));
    const cache = new OpenCodeCatalogCache();
    expect(
      await resolveServeVariant(
        client,
        { providerID: "anthropic", modelID: "sonnet" },
        undefined,
        cache
      )
    ).toBeUndefined();
    expect(await resolveServeVariant(client, undefined, "high", cache)).toBe("high");
    expect(calls()).toBe(0);
  });
});
