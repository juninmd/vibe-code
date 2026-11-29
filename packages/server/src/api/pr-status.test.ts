import { describe, expect, it } from "bun:test";
import type { PrStatus } from "@vibe-code/shared";
import { Hono } from "hono";
import { createDb } from "../db";
import { PrStatusCache } from "../git/pr-status";
import { createPrStatusRouter, MAX_PR_STATUS_IDS } from "./pr-status";

const status = { number: 1, state: "open", checks: null } as PrStatus;

function build() {
  const db = createDb(":memory:");
  const loaded: string[] = [];
  const cache = new PrStatusCache(async (url) => {
    loaded.push(url);
    return status;
  });
  const app = new Hono();
  app.route("/api/pr-status", createPrStatusRouter(db, { getToken: () => "t" }, cache));
  const repo = db.repos.create({ url: "https://github.com/acme/app.git" });
  return { db, app, repo, loaded };
}

describe("/api/pr-status", () => {
  it("answers per task id, null for tasks without a GitHub PR, and skips unknown ids", async () => {
    const { db, app, repo, loaded } = build();
    const withPr = db.tasks.create({ title: "A", repoId: repo.id });
    db.tasks.updateField(withPr.id, "pr_url", "https://github.com/acme/app/pull/1");
    const gitlab = db.tasks.create({ title: "B", repoId: repo.id });
    db.tasks.updateField(gitlab.id, "pr_url", "https://gitlab.com/acme/app/-/merge_requests/1");
    const none = db.tasks.create({ title: "C", repoId: repo.id });

    const res = await app.request(
      `/api/pr-status?ids=${withPr.id},${gitlab.id},${none.id},missing`
    );
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toEqual({ [withPr.id]: status, [gitlab.id]: null, [none.id]: null });
    expect(loaded).toEqual(["https://github.com/acme/app/pull/1"]);
  });

  it("rejects an empty or oversized id list", async () => {
    const { app } = build();
    expect((await app.request("/api/pr-status")).status).toBe(400);
    const ids = Array.from({ length: MAX_PR_STATUS_IDS + 1 }, (_, i) => `t${i}`).join(",");
    expect((await app.request(`/api/pr-status?ids=${ids}`)).status).toBe(400);
  });
});
