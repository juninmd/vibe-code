import { describe, expect, it } from "bun:test";
import { CONTENT_SECURITY_POLICY, PERMISSIONS_POLICY } from "./headers";

describe("security headers", () => {
  it("keeps scripts first-party and closing framing/objects", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("base-uri 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-eval");
    expect(PERMISSIONS_POLICY).toContain("camera=()");
  });
});
