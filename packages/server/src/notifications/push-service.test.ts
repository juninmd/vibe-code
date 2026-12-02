import { describe, expect, it } from "bun:test";
import { createDb } from "../db";
import {
  createPushService,
  notificationFor,
  type PushPayload,
  subscribePush,
} from "./push-service";
import type { WebPushSender } from "./web-push";

const KEYS = {
  publicKey:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
};
const SUBSCRIPTION = {
  endpoint: "https://push.example.com/subscription/1",
  p256dh: KEYS.publicKey,
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};

function fakeSender(outcome: "sent" | "expired" | "failed" = "sent") {
  const sent: PushPayload[] = [];
  const sender: WebPushSender = {
    async send(_subscription, payload) {
      sent.push(payload as PushPayload);
      return outcome;
    },
  };
  return { sender, sent };
}

describe("notificationFor", () => {
  it("turns a pending question into a notification", () => {
    const db = createDb(":memory:");
    const repo = db.repos.create({ url: "https://github.com/test/notify.git" });
    const task = db.tasks.create({
      repoId: repo.id,
      title: "Corrigir o login",
      description: "Corrigir o login",
      engine: "opencode",
    });

    const notification = notificationFor(db, {
      type: "question_requested",
      question: {
        id: "q1",
        taskId: task.id,
        runId: "run",
        createdAt: new Date().toISOString(),
        questions: [{ question: "Qual navegador?", header: "Alvo", options: [] }],
      },
    });

    expect(notification?.payload.kind).toBe("question");
    expect(notification?.payload.body).toContain("Corrigir o login");
    expect(notification?.payload.url).toBe(`/?session=${task.id}`);
  });

  it("ignores messages nobody has to act on", () => {
    const db = createDb(":memory:");
    expect(notificationFor(db, { type: "task_updated", task: { id: "t" } as never })).toBeNull();
    expect(
      notificationFor(db, {
        type: "run_updated",
        run: { id: "r", taskId: "t", status: "running" } as never,
      })
    ).toBeNull();
  });
});

describe("createPushService", () => {
  it("sends to the account's devices and drops expired subscriptions", async () => {
    const db = createDb(":memory:");
    subscribePush(db, null, SUBSCRIPTION);
    const { sender, sent } = fakeSender("expired");
    const service = createPushService({ db, sender, keys: KEYS, env: {} });

    const result = await service.sendToAccount(null, {
      kind: "test",
      title: "Vibe Code",
      body: "oi",
      tag: "t",
      url: "/",
    });

    expect(sent).toHaveLength(1);
    expect(result.expired).toBe(1);
    expect(service.publicKey()).toBe(KEYS.publicKey);
  });

  it("does not crash when the VAPID keys cannot be persisted", () => {
    const db = createDb(":memory:");
    const original = db.settings;
    Object.defineProperty(db, "settings", {
      configurable: true,
      value: {
        get: (key: string) => original.get(key),
        getAll: () => original.getAll(),
        set: () => {
          throw new Error('"push_vapid_public" needs a signed-in account');
        },
      },
    });
    const service = createPushService({ db, env: {}, sender: fakeSender().sender });
    expect(service.publicKey().length).toBeGreaterThan(80);
  });

  it("deduplicates repeated attention events for the same session", async () => {
    const db = createDb(":memory:");
    const repo = db.repos.create({ url: "https://github.com/test/dedupe.git" });
    const task = db.tasks.create({
      repoId: repo.id,
      title: "Dedupe",
      description: "Dedupe",
      engine: "opencode",
    });
    const { sender, sent } = fakeSender();
    let clock = 1_000;
    const service = createPushService({
      db,
      sender,
      keys: KEYS,
      env: {},
      now: () => clock,
      dedupeMs: 15_000,
    });
    subscribePush(db, null, SUBSCRIPTION);

    const message = {
      type: "question_requested" as const,
      question: {
        id: "q1",
        taskId: task.id,
        runId: "run",
        createdAt: new Date().toISOString(),
        questions: [{ question: "?", header: "h", options: [] }],
      },
    };
    service.handleMessage(message);
    service.handleMessage(message);
    await Bun.sleep(5);
    clock += 20_000;
    service.handleMessage(message);
    await Bun.sleep(5);

    // Two sends, not three: the duplicate inside the window is dropped.
    expect(sent).toHaveLength(2);
  });
});
