import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { allowedCorsOrigins, corsOriginFor } from "./cors";

const production = { NODE_ENV: "production", VIBE_CODE_PUBLIC_URL: "https://vibe.example.com/" };
const dev = { NODE_ENV: "development" } as const;

describe("CORS policy", () => {
  it("only echoes the configured public origin", () => {
    expect(corsOriginFor("https://vibe.example.com", production)).toBe("https://vibe.example.com");
    expect(corsOriginFor("https://evil.example", production)).toBeUndefined();
    expect(corsOriginFor("null", production)).toBeUndefined();
    expect(corsOriginFor(undefined, production)).toBeUndefined();
  });

  it("accepts extra origins from VIBE_CODE_CORS_ORIGINS, normalized", () => {
    const env = { ...production, VIBE_CODE_CORS_ORIGINS: "https://app.example/,https://b.example" };
    expect(corsOriginFor("https://app.example", env)).toBe("https://app.example");
    expect(corsOriginFor("https://b.example", env)).toBe("https://b.example");
    expect(corsOriginFor("https://app.example.evil", env)).toBeUndefined();
  });

  it("allows the local Vite ports only outside production", () => {
    expect(corsOriginFor("http://localhost:5173", dev)).toBe("http://localhost:5173");
    expect(allowedCorsOrigins(production).has("http://localhost:5173")).toBe(false);
  });

  it("does not leak an Access-Control-Allow-Origin to an unknown site", async () => {
    const app = new Hono();
    app.use(
      "*",
      cors({ origin: (origin) => corsOriginFor(origin, production), credentials: true })
    );
    app.get("/api/health", (c) => c.json({ ok: true }));

    const evil = await app.request("/api/health", { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const own = await app.request("/api/health", {
      headers: { Origin: "https://vibe.example.com" },
    });
    expect(own.headers.get("access-control-allow-origin")).toBe("https://vibe.example.com");
  });
});
