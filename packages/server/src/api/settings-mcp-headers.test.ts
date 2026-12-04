import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { createDb } from "../db";
import { createSettingsRouter } from "./settings";

function buildApp() {
  const db = createDb(":memory:");
  db.settings.set("auth_enabled", "false");
  const app = new Hono();
  app.route("/api/settings", createSettingsRouter(db));
  return { app, db };
}

const remoteServer = {
  type: "remote",
  url: "https://mcp.example.test/sse",
  enabled: true,
  headers: { Authorization: "Bearer sk-live-remote-secret", "x-tenant": "acme" },
};

describe("Settings API - remote MCP headers", () => {
  it("GET masks remote server header values so secrets never leave the server", async () => {
    const { app, db } = buildApp();
    db.settings.set("mcp_servers", JSON.stringify({ remote: remoteServer }));

    const res = await app.request("/api/settings");
    const text = await res.text();

    expect(text).not.toContain("sk-live-remote-secret");
    const body = JSON.parse(text);
    expect(body.data.mcpServers.remote.headers.Authorization).not.toBe(
      remoteServer.headers.Authorization
    );
    expect(body.data.mcpServers.remote.headers.Authorization.endsWith("cret")).toBe(true);
  });

  it("PUT restores the stored header value when the client sends back the masked placeholder", async () => {
    const { app, db } = buildApp();
    db.settings.set("mcp_servers", JSON.stringify({ remote: remoteServer }));

    const putRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mcpServers: {
          remote: {
            ...remoteServer,
            headers: { Authorization: `${"•".repeat(24)}cret`, "x-tenant": "acme" },
          },
        },
      }),
    });
    expect(putRes.status).toBe(200);

    const stored = JSON.parse(db.settings.get("mcp_servers") as string);
    expect(stored.remote.headers.Authorization).toBe("Bearer sk-live-remote-secret");
    expect(stored.remote.headers["x-tenant"]).toBe("acme");
  });

  it("PUT stores a new header value that the user typed in place of the placeholder", async () => {
    const { app, db } = buildApp();
    db.settings.set("mcp_servers", JSON.stringify({ remote: remoteServer }));

    const putRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mcpServers: {
          remote: { ...remoteServer, headers: { ...remoteServer.headers, "x-tenant": "globex" } },
        },
      }),
    });
    expect(putRes.status).toBe(200);

    const stored = JSON.parse(db.settings.get("mcp_servers") as string);
    expect(stored.remote.headers["x-tenant"]).toBe("globex");
    expect(stored.remote.headers.Authorization).toBe("Bearer sk-live-remote-secret");
  });
});
