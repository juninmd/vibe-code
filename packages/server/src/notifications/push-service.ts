/**
 * Web Push service: subscriptions per account, VAPID keys and the attention
 * events that are worth a notification.
 *
 * A subscription belongs to the account that created it. In single-operator
 * deployments (API key or auth off) the account is null and the subscription
 * matches null-owner tasks only.
 */

import type { WsServerMessage } from "@vibe-code/shared";
import type { Db } from "../db";
import {
  createWebPushSender,
  generateVapidKeys,
  isUsableSubscriptionKey,
  type PushSubscriptionRecord,
  type VapidKeys,
  type WebPushOutcome,
  type WebPushSender,
} from "./web-push";

const SETTING_PUBLIC = "push_vapid_public";
const SETTING_PRIVATE = "push_vapid_private";

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}

export interface StoredPushSubscription extends PushSubscriptionRecord {
  accountId: string | null;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Collapses repeated notifications for the same session in the tray. */
  tag: string;
  url: string;
  kind: "question" | "approval" | "completed" | "failed" | "test";
}

const ENDPOINT_MAX = 2_000;
const DEDUPE_MS = 15_000;

/** Accepts only https push endpoints; the payload never leaves the browser's service. */
export function isValidPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length > ENDPOINT_MAX) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export function subscribePush(
  db: Db,
  accountId: string | null,
  input: PushSubscriptionInput
): void {
  db.raw
    .query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, account_id, user_agent)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         account_id = excluded.account_id,
         user_agent = excluded.user_agent,
         failures = 0`
    )
    .run(input.endpoint, input.p256dh, input.auth, accountId, input.userAgent ?? null);
}

export function unsubscribePush(db: Db, accountId: string | null, endpoint: string): number {
  const result = db.raw
    .query("DELETE FROM push_subscriptions WHERE endpoint = ? AND account_id IS ?")
    .run(endpoint, accountId);
  return result.changes;
}

export function listPushSubscriptions(db: Db, accountId: string | null): StoredPushSubscription[] {
  const rows = db.raw
    .query(
      `SELECT id, endpoint, p256dh, auth, account_id FROM push_subscriptions
       WHERE account_id IS ? ORDER BY created_at`
    )
    .all(accountId) as Array<{
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    account_id: string | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    accountId: row.account_id,
  }));
}

export function countPushSubscriptions(db: Db, accountId: string | null): number {
  const row = db.raw
    .query("SELECT COUNT(*) AS total FROM push_subscriptions WHERE account_id IS ?")
    .get(accountId) as { total: number } | undefined;
  return row?.total ?? 0;
}

function deleteSubscription(db: Db, id: string): void {
  db.raw.query("DELETE FROM push_subscriptions WHERE id = ?").run(id);
}

function recordOutcome(db: Db, id: string, outcome: WebPushOutcome): void {
  if (outcome === "sent") {
    db.raw
      .query(
        "UPDATE push_subscriptions SET last_success_at = datetime('now'), failures = 0 WHERE id = ?"
      )
      .run(id);
    return;
  }
  db.raw.query("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?").run(id);
}

/** The account that owns the task's repository workspace, if any. */
export function ownerAccountForTask(db: Db, taskId: string): string | null {
  const row = db.raw
    .query(
      `SELECT w.owner_account_id AS account
       FROM tasks t
       JOIN repositories r ON r.id = t.repo_id
       JOIN workspaces w ON w.id = r.workspace_id
       WHERE t.id = ?`
    )
    .get(taskId) as { account: string | null } | undefined;
  return row?.account ?? null;
}

export interface PushService {
  readonly enabled: boolean;
  publicKey(): string;
  sendToAccount(
    accountId: string | null,
    payload: PushPayload
  ): Promise<{
    sent: number;
    expired: number;
    failed: number;
  }>;
  handleMessage(message: WsServerMessage): void;
}

export interface PushServiceOptions {
  db: Db;
  /** Absolute URL used to open the session from the notification. */
  baseUrl?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  dedupeMs?: number;
  /** Injected in tests. */
  sender?: WebPushSender;
  /** Injected in tests so keys do not need a database write. */
  keys?: VapidKeys;
}

function vapidSubject(env: NodeJS.ProcessEnv, baseUrl: string): string {
  const configured = env.VIBE_PUSH_SUBJECT?.trim();
  if (configured) return configured;
  try {
    return new URL(baseUrl).origin;
  } catch {
    return "mailto:ops@localhost";
  }
}

function resolveKeys(db: Db, env: NodeJS.ProcessEnv): VapidKeys {
  const publicKey = env.VIBE_PUSH_VAPID_PUBLIC?.trim() || db.settings.get(SETTING_PUBLIC);
  const privateKey = env.VIBE_PUSH_VAPID_PRIVATE?.trim() || db.settings.get(SETTING_PRIVATE);
  if (publicKey && privateKey) return { publicKey, privateKey };
  const generated = generateVapidKeys();
  try {
    db.settings.set(SETTING_PUBLIC, generated.publicKey);
    db.settings.set(SETTING_PRIVATE, generated.privateKey);
  } catch (error) {
    // Push is optional: never take the server down because the key could not be
    // persisted. The pair stays in memory for this process.
    console.warn("[push] VAPID keys are not persisted:", error);
  }
  return generated;
}

function truncate(text: string, limit = 180): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

/**
 * Builds the notification for a stream message, or null when the message is not
 * something a person has to act on. Questions and approvals are the valuable
 * ones: the agent is blocked until someone answers.
 */
export function notificationFor(
  db: Db,
  message: WsServerMessage
): { taskId: string; payload: PushPayload } | null {
  const sessionUrl = (taskId: string) => `/?session=${encodeURIComponent(taskId)}`;
  const titleOf = (taskId: string) =>
    db.tasks.getById(taskId)?.title?.trim() || "Sessão sem título";

  if (message.type === "question_requested") {
    const { question } = message;
    const first = question.questions[0];
    return {
      taskId: question.taskId,
      payload: {
        kind: "question",
        title: "O agente precisa de uma resposta",
        body: `${titleOf(question.taskId)}: ${truncate(first?.question ?? "Pergunta do agente")}`,
        tag: `question-${question.taskId}`,
        url: sessionUrl(question.taskId),
      },
    };
  }

  if (message.type === "tool_approval_requested") {
    const { approval } = message;
    const target = approval.patterns[0] ?? approval.permission;
    return {
      taskId: approval.taskId,
      payload: {
        kind: "approval",
        title: "Aprovação necessária",
        body: `${titleOf(approval.taskId)}: ${truncate(target)}`,
        tag: `approval-${approval.taskId}`,
        url: sessionUrl(approval.taskId),
      },
    };
  }

  if (message.type === "run_updated") {
    const { run } = message;
    if (run.status === "completed") {
      return {
        taskId: run.taskId,
        payload: {
          kind: "completed",
          title: "Turno concluído",
          body: titleOf(run.taskId),
          tag: `run-${run.taskId}`,
          url: sessionUrl(run.taskId),
        },
      };
    }
    if (run.status === "failed") {
      return {
        taskId: run.taskId,
        payload: {
          kind: "failed",
          title: "O turno falhou",
          body: titleOf(run.taskId),
          tag: `run-${run.taskId}`,
          url: sessionUrl(run.taskId),
        },
      };
    }
  }

  return null;
}

export function createPushService(options: PushServiceOptions): PushService {
  const { db } = options;
  const env = options.env ?? process.env;
  const baseUrl = options.baseUrl ?? env.VIBE_CODE_PUBLIC_URL ?? "http://localhost:3000";
  const now = options.now ?? Date.now;
  const dedupeMs = options.dedupeMs ?? DEDUPE_MS;
  const keys = options.keys ?? resolveKeys(db, env);
  const sender =
    options.sender ?? createWebPushSender({ keys, subject: vapidSubject(env, baseUrl) });
  const enabled = env.VIBE_PUSH_ENABLED !== "false" && db.settings.get("push_enabled") !== "false";
  const recent = new Map<string, number>();

  async function sendToAccount(accountId: string | null, payload: PushPayload) {
    const totals = { sent: 0, expired: 0, failed: 0 };
    if (!enabled) return totals;
    for (const subscription of listPushSubscriptions(db, accountId)) {
      try {
        const outcome = await sender.send(subscription, payload);
        totals[outcome] += 1;
        if (outcome === "expired") deleteSubscription(db, subscription.id);
        else recordOutcome(db, subscription.id, outcome);
      } catch {
        totals.failed += 1;
        recordOutcome(db, subscription.id, "failed");
      }
    }
    return totals;
  }

  return {
    enabled,
    publicKey: () => keys.publicKey,
    sendToAccount,
    handleMessage(message) {
      if (!enabled) return;
      const notification = notificationFor(db, message);
      if (!notification) return;
      const key = `${notification.taskId}:${notification.payload.kind}`;
      const last = recent.get(key);
      const stamp = now();
      if (last !== undefined && stamp - last < dedupeMs) return;
      recent.set(key, stamp);
      if (recent.size > 500) {
        for (const [entry, time] of recent) {
          if (stamp - time > dedupeMs) recent.delete(entry);
        }
      }
      const accountId = ownerAccountForTask(db, notification.taskId);
      void sendToAccount(accountId, notification.payload).catch(() => {});
    },
  };
}

export { isUsableSubscriptionKey };
