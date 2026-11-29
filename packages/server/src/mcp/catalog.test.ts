import { describe, expect, it } from "bun:test";
import { createDb } from "../db";
import { createConnectFlows } from "../integrations/connect-flows";
import { createIntegrationsRouter } from "../integrations/router";
import { MCP_CATALOG } from "./catalog";
import { NPX_NEUTRAL, readUserMcpServers, resolveMcpServers } from "./default-servers";

function setup() {
  const db = createDb(":memory:");
  const app = createIntegrationsRouter(db, createConnectFlows());
  const send = (method: string, path: string, body?: unknown) =>
    app.request(`http://h/mcp/catalog${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  return { db, send };
}

describe("MCP marketplace", () => {
  it("pins every package so npx never runs whatever was published last", () => {
    for (const item of MCP_CATALOG)
      expect(item.package).toMatch(/^(@[\w-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/);
    expect(new Set(MCP_CATALOG.map((item) => item.id)).size).toBe(MCP_CATALOG.length);
  });

  it("installs into mcp_servers so the next run gets it, and keeps other servers", async () => {
    const { db, send } = setup();
    db.settings.set("mcp_servers", JSON.stringify({ mine: { type: "remote", url: "https://x" } }));
    const res = await send("PUT", "/notion", { values: { NOTION_TOKEN: " ntn_abc ", other: "x" } });
    expect(res.status).toBe(200);
    const list = (await res.json()).data as { id: string; installed: boolean }[];
    expect(list.find((item) => item.id === "notion")?.installed).toBe(true);

    const servers = await resolveMcpServers(db.settings, { env: {}, which: () => null });
    expect(servers.mine).toEqual({ type: "remote", url: "https://x" });
    expect(servers.notion).toEqual({
      type: "local",
      command: ["node", NPX_NEUTRAL, "@notionhq/notion-mcp-server@2.6.1"],
      enabled: true,
      environment: { NOTION_TOKEN: "ntn_abc" },
    });
  });

  it("turns list fields into arguments after the pinned command", async () => {
    const { db, send } = setup();
    expect((await send("PUT", "/filesystem", { values: { paths: "/a, /b ," } })).status).toBe(200);
    expect(readUserMcpServers(db.settings).filesystem?.command).toEqual([
      "node",
      NPX_NEUTRAL,
      "@modelcontextprotocol/server-filesystem@2.3.0",
      "/a",
      "/b",
    ]);
  });

  it("refuses missing required fields, flag-like args, newlines and unknown servers", async () => {
    const { db, send } = setup();
    expect((await send("PUT", "/postgres", { values: { POSTGRES_HOST: "db" } })).status).toBe(400);
    expect((await send("PUT", "/filesystem", { values: { paths: "/a,--x" } })).status).toBe(400);
    expect((await send("PUT", "/notion", { values: { NOTION_TOKEN: "a\nb" } })).status).toBe(400);
    expect((await send("PUT", "/evil", { values: {} })).status).toBe(404);
    expect(readUserMcpServers(db.settings)).toEqual({});
  });

  it("uninstalls only the catalog entry", async () => {
    const { db, send } = setup();
    await send("PUT", "/memory", { values: {} });
    db.settings.set(
      "mcp_servers",
      JSON.stringify({ ...readUserMcpServers(db.settings), mine: { type: "local" } })
    );
    expect((await send("DELETE", "/memory")).status).toBe(200);
    expect(Object.keys(readUserMcpServers(db.settings))).toEqual(["mine"]);
  });
});
