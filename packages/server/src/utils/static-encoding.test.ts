import { describe, expect, it } from "bun:test";
import { acceptsGzip, clearGzipCache, gzipCached, isCompressible } from "./static-encoding";

describe("static encoding", () => {
  it("reads the accept-encoding header without false positives", () => {
    expect(acceptsGzip("gzip, deflate, br")).toBe(true);
    expect(acceptsGzip("br;q=1, gzip;q=0.8")).toBe(true);
    expect(acceptsGzip("identity")).toBe(false);
    expect(acceptsGzip(null)).toBe(false);
  });

  it("compresses only text assets above the threshold", () => {
    expect(isCompressible("js", 200_000)).toBe(true);
    expect(isCompressible("css", 200_000)).toBe(true);
    expect(isCompressible("png", 200_000)).toBe(false);
    expect(isCompressible("js", 200)).toBe(false);
  });

  it("returns a cached body for the same key and a fresh one otherwise", () => {
    clearGzipCache();
    const input = Buffer.from("x".repeat(4_000));
    const first = gzipCached("a:1:4000", input);
    const second = gzipCached("a:1:4000", input);
    expect(second).toBe(first);
    expect(first.byteLength).toBeLessThan(input.byteLength);
    expect(gzipCached("a:2:4000", input)).not.toBe(first);
  });
});
