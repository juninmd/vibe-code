import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { getCurrentUser } from "../auth";
import type { Db } from "../db";
import {
  countPushSubscriptions,
  isUsableSubscriptionKey,
  isValidPushEndpoint,
  type PushService,
  subscribePush,
  unsubscribePush,
} from "../notifications/push-service";

const SubscribeSchema = z.object({
  endpoint: z.string().min(1).max(2_000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});

const UnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2_000) });

/**
 * Web Push subscriptions. The public key has no secrets; the subscription keys
 * are the browser's own and are only used to encrypt payloads to that device.
 */
export function createPushRouter(db: Db, service: PushService) {
  const router = new Hono();

  const accountIdOf = (c: Context) => getCurrentUser(db, c)?.accountId ?? null;

  router.get("/config", (c) => {
    const accountId = accountIdOf(c);
    return c.json({
      data: {
        enabled: service.enabled,
        publicKey: service.publicKey(),
        subscriptions: countPushSubscriptions(db, accountId),
      },
    });
  });

  router.post("/subscribe", async (c) => {
    if (!service.enabled) {
      return c.json(
        { error: "push_disabled", message: "Notificações push estão desligadas." },
        503
      );
    }
    const parsed = SubscribeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_subscription", message: "Assinatura inválida." }, 400);
    }
    const { endpoint, keys } = parsed.data;
    if (!isValidPushEndpoint(endpoint)) {
      return c.json(
        { error: "invalid_endpoint", message: "O endpoint de push precisa ser https." },
        400
      );
    }
    if (!isUsableSubscriptionKey(keys.p256dh, keys.auth)) {
      return c.json({ error: "invalid_keys", message: "Chaves de push inválidas." }, 400);
    }
    subscribePush(db, accountIdOf(c), {
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: c.req.header("user-agent") ?? undefined,
    });
    return c.json({ data: { subscribed: true } }, 201);
  });

  router.post("/unsubscribe", async (c) => {
    const parsed = UnsubscribeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_subscription", message: "Endpoint inválido." }, 400);
    }
    const removed = unsubscribePush(db, accountIdOf(c), parsed.data.endpoint);
    return c.json({ data: { removed } });
  });

  router.post("/test", async (c) => {
    const accountId = accountIdOf(c);
    const result = await service.sendToAccount(accountId, {
      kind: "test",
      title: "Vibe Code",
      body: "Notificações ativas neste dispositivo.",
      tag: "push-test",
      url: "/",
    });
    return c.json({ data: result });
  });

  return router;
}
