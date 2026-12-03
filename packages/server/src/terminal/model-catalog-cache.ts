/**
 * Short-lived cache for the harness model catalog.
 *
 * Building it spawns the CLI (`opencode models`, `api get /api/model`) and can
 * take seconds; the settings doctor and the composer picker ask for it on every
 * mount. The catalog only changes when a provider key or the CLI changes, so a
 * 30 s window plus an explicit invalidation on settings writes is enough.
 */

import type { HarnessModel } from "@vibe-code/shared";

export const MODEL_CATALOG_TTL_MS = 30_000;
const MAX_ENTRIES = 16;

interface Entry {
  at: number;
  models: HarnessModel[];
}

const cache = new Map<string, Entry>();

export function readModelCatalog(key: string, now = Date.now()): HarnessModel[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (now - hit.at >= MODEL_CATALOG_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.models;
}

export function writeModelCatalog(key: string, models: HarnessModel[], now = Date.now()): void {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: now, models });
}

/** Called after a provider key, gateway or engine change. */
export function clearModelCatalogCache(): void {
  cache.clear();
}

export async function withModelCatalog(
  key: string,
  load: () => Promise<HarnessModel[]>
): Promise<HarnessModel[]> {
  const cached = readModelCatalog(key);
  if (cached) return cached;
  const models = await load();
  // An empty catalog is usually a transient CLI failure; do not pin it.
  if (models.length > 0) writeModelCatalog(key, models);
  return models;
}
