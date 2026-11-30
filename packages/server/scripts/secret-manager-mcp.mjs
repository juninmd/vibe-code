#!/usr/bin/env node
/**
 * Stdio MCP server for Google Secret Manager: secrets_list, secrets_read and
 * secrets_create. Auth is ADC; values are never logged (stderr carries only
 * secret names and error messages). SECRET_MANAGER_READ_ONLY=true hides create.
 */
import { createInterface } from "node:readline";
import { createSecretManagerClient } from "../src/secret-manager/client.mjs";

const project = process.env.GOOGLE_CLOUD_PROJECT;
const readOnly = process.env.SECRET_MANAGER_READ_ONLY === "true";
const client = createSecretManagerClient();

const text = (value) => ({ content: [{ type: "text", text: value }] });
const projectProp = { type: "string", description: "Google Cloud project id; defaults to the configured one." };
const TOOLS = [
  {
    name: "secrets_list",
    description: "List secret names in the project (never values).",
    inputSchema: {
      type: "object",
      properties: { project: projectProp, filter: { type: "string", description: "Secret Manager filter, e.g. name:github" } },
    },
    run: async (a) => text(JSON.stringify((await client.list(a.project ?? project, { filter: a.filter })).secrets)),
  },
  {
    name: "secrets_read",
    description:
      "Read a secret value. Use it to configure the task; never print it in messages, commits, PR text or logs.",
    inputSchema: {
      type: "object",
      properties: { project: projectProp, name: { type: "string" }, version: { type: "string", description: "'latest' or a number" } },
      required: ["name"],
    },
    run: async (a) => text(await client.access(a.project ?? project, a.name, a.version)),
  },
  {
    name: "secrets_create",
    description: "Create a secret (or add a new version when it exists).",
    inputSchema: {
      type: "object",
      properties: { project: projectProp, name: { type: "string" }, value: { type: "string" } },
      required: ["name", "value"],
    },
    run: async (a) => {
      const { version } = await client.create(a.project ?? project, a.name, a.value);
      return text(`Secret ${a.name} stored as version ${version}.`);
    },
  },
].filter((tool) => !(readOnly && tool.name === "secrets_create"));

async function handle(msg) {
  switch (msg.method) {
    case "initialize":
      return {
        protocolVersion: msg.params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "secret-manager", version: "1.0.0" },
      };
    case "tools/list":
      return { tools: TOOLS.map(({ run, ...tool }) => tool) };
    case "tools/call": {
      const tool = TOOLS.find((item) => item.name === msg.params?.name);
      if (!tool) throw Object.assign(new Error("Unknown tool"), { code: -32602 });
      try {
        return await tool.run(msg.params.arguments ?? {});
      } catch (error) {
        return { ...text(`Error: ${error.message}`), isError: true };
      }
    }
    case "ping":
      return {};
    default:
      throw Object.assign(new Error("Method not found"), { code: -32601 });
  }
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // notifications need no reply
  try {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: await handle(msg) })}\n`);
  } catch (error) {
    const body = { code: error.code ?? -32603, message: error.message };
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: body })}\n`);
  }
});
