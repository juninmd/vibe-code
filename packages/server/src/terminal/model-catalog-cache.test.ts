import { describe, expect, it } from "bun:test";
import type { HarnessModel } from "@vibe-code/shared";
import {
  clearModelCatalogCache,
  MODEL_CATALOG_TTL_MS,
  readModelCatalog,
  withModelCatalog,
  writeModelCatalog,
} from "./model-catalog-cache";

const models: HarnessModel[] = [{ id: "opencode-go/glm-5", name: "GLM 5", efforts: [] }];

describe("model catalog cache", () => {
  it("serves a fresh entry and drops it after the ttl", () => {
    clearModelCatalogCache();
    writeModelCatalog("opencode:acc", models, 1_000);
    expect(readModelCatalog("opencode:acc", 1_000 + MODEL_CATALOG_TTL_MS - 1)).toEqual(models);
    expect(readModelCatalog("opencode:acc", 1_000 + MODEL_CATALOG_TTL_MS)).toBeNull();
  });

  it("loads once and reuses the result", async () => {
    clearModelCatalogCache();
    let calls = 0;
    const load = async () => {
      calls += 1;
      return models;
    };
    await withModelCatalog("opencode:acc", load);
    await withModelCatalog("opencode:acc", load);
    expect(calls).toBe(1);
  });

  it("does not pin an empty catalog", async () => {
    clearModelCatalogCache();
    let calls = 0;
    const empty = async () => {
      calls += 1;
      return [];
    };
    await withModelCatalog("opencode:acc", empty);
    await withModelCatalog("opencode:acc", empty);
    expect(calls).toBe(2);
  });
});
