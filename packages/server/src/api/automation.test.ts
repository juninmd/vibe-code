import { describe, expect, it } from "bun:test";
import { createAutomationRouter } from "./automation";

const task = (order: number) => ({ title: `task ${order}`, order });

function post(body: unknown) {
  return createAutomationRouter().request("/validate-plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /validate-plan", () => {
  it("rejects a plan with more tasks than the cap with 400, before any LLM review", async () => {
    const tasks = Array.from({ length: 201 }, (_, i) => task(i));
    const res = await post({ goal: "ship", tasks });
    expect(res.status).toBe(400);
  });

  it("accepts a plan exactly at the cap", async () => {
    const saved = { base: process.env.LITELLM_BASE_URL, key: process.env.OPENAI_API_KEY };
    delete process.env.LITELLM_BASE_URL;
    delete process.env.OPENAI_API_KEY;
    try {
      const tasks = Array.from({ length: 200 }, (_, i) => task(i));
      const res = await post({ goal: "ship", tasks });
      expect(res.status).toBe(200);
    } finally {
      if (saved.base === undefined) delete process.env.LITELLM_BASE_URL;
      else process.env.LITELLM_BASE_URL = saved.base;
      if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = saved.key;
    }
  });
});
