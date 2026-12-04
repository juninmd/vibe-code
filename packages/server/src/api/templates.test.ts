import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as realOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

// Bun resolves homedir() once, so point it at a temp dir per test; never touch the real home.
let fakeHome: string | undefined;
mock.module("node:os", () => ({
  ...realOs,
  homedir: () => fakeHome ?? realOs.homedir(),
}));
const { createTemplatesRouter } = await import("./templates");

const emptyIndex = { skills: [], rules: [], agents: [], workflows: [] };
const skillsLoader = { load: async () => emptyIndex, invalidate: () => {} };

describe("template name validation", () => {
  let home: string;
  let templatesDir: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "tpl-home-"));
    fakeHome = home;
    templatesDir = join(home, ".vibe-code", "templates");
    mkdirSync(templatesDir, { recursive: true });
  });
  afterEach(() => {
    fakeHome = undefined;
    rmSync(home, { recursive: true, force: true });
  });

  const app = () => {
    const a = new Hono();
    a.route("/api/templates", createTemplatesRouter({} as never, skillsLoader as never));
    return a;
  };
  const post = (path: string, body: unknown) =>
    app().request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("exports a template under a safe name", async () => {
    const res = await post("/api/templates/export", { name: "team-v1" });
    expect(res.status).toBe(200);
    expect(existsSync(join(templatesDir, "team-v1.json"))).toBe(true);
  });

  it("rejects traversal names on export without writing outside the templates dir", async () => {
    for (const name of ["../../escaped", "..", ".", "a/b", "x".repeat(65)]) {
      const res = await post("/api/templates/export", { name });
      expect(res.status).toBe(400);
    }
    expect(existsSync(join(home, "escaped.json"))).toBe(false);
  });

  it("rejects traversal names on download without reading outside the templates dir", async () => {
    writeFileSync(join(home, "secret.json"), '{"leak":true}');
    const res = await app().request("/api/templates/..%2F..%2Fsecret/download");
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("leak");
  });

  it("rejects traversal names on import", async () => {
    const res = await post("/api/templates/import", { name: "../../secret" });
    expect(res.status).toBe(400);
  });

  it("rejects bundle entries whose name escapes ~/.agents", async () => {
    writeFileSync(
      join(templatesDir, "bad.json"),
      JSON.stringify({
        skills: [{ name: "../../evil", content: "pwned" }],
        rules: [],
        agents: [],
        workflows: [],
      })
    );
    const res = await post("/api/templates/import", { name: "bad" });
    expect(res.status).toBe(400);
    expect(existsSync(join(home, "evil"))).toBe(false);
  });

  it("imports a valid bundle into ~/.agents", async () => {
    writeFileSync(
      join(templatesDir, "ok.json"),
      JSON.stringify({
        skills: [{ name: "my-skill", content: "# skill" }],
        rules: [],
        agents: [],
        workflows: [],
      })
    );
    const res = await post("/api/templates/import", { name: "ok" });
    expect(res.status).toBe(200);
    expect(readFileSync(join(home, ".agents", "skills", "my-skill", "SKILL.md"), "utf8")).toBe(
      "# skill"
    );
  });
});
