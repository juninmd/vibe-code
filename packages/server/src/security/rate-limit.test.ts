import { describe, expect, it } from "bun:test";
import { clientKey, FixedWindowLimiter } from "./rate-limit";

describe("FixedWindowLimiter", () => {
  it("allows the limit and then refuses until the window resets", () => {
    let now = 1_000;
    const limiter = new FixedWindowLimiter(2, 60_000, () => now);
    expect(limiter.take("1.2.3.4")).toBe(true);
    expect(limiter.take("1.2.3.4")).toBe(true);
    expect(limiter.take("1.2.3.4")).toBe(false);
    now += 60_000;
    expect(limiter.take("1.2.3.4")).toBe(true);
  });

  it("counts each client separately", () => {
    const limiter = new FixedWindowLimiter(1, 60_000);
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    expect(limiter.take("b")).toBe(true);
  });

  it("uses the first X-Forwarded-For address, then X-Real-IP", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe(
      "203.0.113.9"
    );
    expect(clientKey(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientKey(new Headers())).toBe("unknown");
  });
});
