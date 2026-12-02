/**
 * On-the-fly gzip for the web build served by the server.
 *
 * Hashed assets are immutable, so the compressed copy is cached by
 * path+mtime+size and never invalidated by hand. The cache is bounded: a deploy
 * replaces the whole hashed set and the old entries are evicted in order.
 */

import { gzipSync } from "bun";

const COMPRESSIBLE = new Set(["js", "css", "svg", "json", "webmanifest", "html", "txt", "map"]);
const MIN_BYTES = 1_024;
const MAX_ENTRIES = 64;

const cache = new Map<string, Uint8Array<ArrayBuffer>>();

export function acceptsGzip(header: string | null): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part === "gzip" || part.startsWith("gzip;"));
}

export function isCompressible(extension: string, size: number): boolean {
  return size >= MIN_BYTES && COMPRESSIBLE.has(extension);
}

/** Gzip with a bounded cache keyed by the caller (path + mtime + size). */
export function gzipCached(key: string, content: Buffer): Uint8Array<ArrayBuffer> {
  const hit = cache.get(key);
  if (hit) return hit;
  const compressed = gzipSync(new Uint8Array(content), { level: 6 });
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, compressed);
  return compressed;
}

/** Test seam: drops every cached compressed body. */
export function clearGzipCache(): void {
  cache.clear();
}
