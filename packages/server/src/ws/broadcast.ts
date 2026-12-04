import type { LogStream, WsServerMessage } from "@vibe-code/shared";
import type { ServerWebSocket } from "bun";
import type { Db } from "../db";
import { redactSecrets } from "../utils/secret-redactor";

export interface WsClient {
  ws: ServerWebSocket<any>;
  subscribedTasks: Set<string>;
  workspaceId: string | null;
  /** Signed-in account socket: a null workspace means no access, not "all". */
  accountScoped: boolean;
}

/**
 * Whether a client may receive a message tagged with `msgWorkspaceId` (null when
 * untagged). An account socket whose workspace does not exist yet has no scope,
 * so it gets nothing; operator sockets (null workspace, not account-scoped) see all.
 */
function canReceive(client: WsClient, msgWorkspaceId: string | null): boolean {
  if (client.accountScoped && client.workspaceId === null) return false;
  return (
    msgWorkspaceId === null || client.workspaceId === null || client.workspaceId === msgWorkspaceId
  );
}

/** How long to accumulate log events before flushing to clients (ms). */
const LOG_BATCH_MS = 30;

/** How long live text accumulates before it is sent; one snapshot per part per window. */
const LIVE_BATCH_MS = 50;

const MAX_USAGE_TASKS = 200;

type UsageMessage = Extract<WsServerMessage, { type: "agent_usage" }>;

type LivePartMessage = {
  runId: string;
  partId: string;
  partType: "text" | "reasoning";
  text: string;
  done: boolean;
};

export class BroadcastHub {
  private clients = new Set<WsClient>();
  private taskWorkspaceCache = new Map<string, string | null>();
  private repoWorkspaceCache = new Map<string, string | null>();
  /** Server-side observers (push notifications); never rendered to clients. */
  private observers = new Set<(message: WsServerMessage) => void>();

  constructor(private db?: Db) {}

  /**
   * Registers a server-side observer for every broadcast message. Returning a
   * function removes the observer. Exceptions in an observer never affect the
   * broadcast itself.
   */
  observe(listener: (message: WsServerMessage) => void): () => void {
    this.observers.add(listener);
    return () => this.observers.delete(listener);
  }

  private notifyObservers(message: WsServerMessage): void {
    for (const listener of this.observers) {
      try {
        listener(message);
      } catch (error) {
        console.warn("[BroadcastHub] observer failed:", error);
      }
    }
  }

  // ─── Log batching ──────────────────────────────────────────────────────────
  // Accumulate agent_log events per task and flush as a single WS message every
  // LOG_BATCH_MS milliseconds. This dramatically reduces WS pressure when an
  // agent emits many lines quickly (e.g. bash output, large file reads).
  private logBatches = new Map<
    string,
    Array<{ runId: string; stream: LogStream; content: string; timestamp: string }>
  >();
  private batchTimer: ReturnType<typeof setTimeout> | null = null;

  // ─── Live text ─────────────────────────────────────────────────────────────
  // Text and reasoning arrive token by token. Each part is sent as a snapshot and coalesced
  // per part, so a burst costs one message and a dropped message heals on the next one.
  private liveParts = new Map<string, Map<string, LivePartMessage>>();
  private liveTimer: ReturnType<typeof setTimeout> | null = null;

  addClient(ws: ServerWebSocket<any>): WsClient {
    const workspaceId = (ws.data as any)?.workspaceId || null;
    const accountScoped = Boolean((ws.data as any)?.accountScoped);
    const client: WsClient = { ws, subscribedTasks: new Set(), workspaceId, accountScoped };
    this.clients.add(client);
    return client;
  }

  removeClient(client: WsClient): void {
    this.clients.delete(client);
  }

  subscribe(client: WsClient, taskId: string): void {
    client.subscribedTasks.add(taskId);
    // A client that opens the session mid-turn still sees the context meter.
    const usage = this.latestUsage.get(taskId);
    if (usage) this.sendTo(client, usage);
  }

  /** The latest context usage per task: replayed on subscribe, never stored on disk. */
  private latestUsage = new Map<string, UsageMessage>();

  publishUsage(taskId: string, message: UsageMessage): void {
    this.latestUsage.delete(taskId);
    this.latestUsage.set(taskId, message);
    // Oldest tasks go first so a long-lived server holds a bounded number.
    while (this.latestUsage.size > MAX_USAGE_TASKS) {
      const oldest = this.latestUsage.keys().next().value;
      if (oldest === undefined) break;
      this.latestUsage.delete(oldest);
    }
    this.broadcastToTask(taskId, message);
  }

  private sendTo(client: WsClient, message: WsServerMessage): void {
    const workspaceId = this.getWorkspaceIdForMessage(message);
    if (workspaceId !== null && client.workspaceId !== null && client.workspaceId !== workspaceId)
      return;
    try {
      client.ws.send(redactSecrets(JSON.stringify(message)));
    } catch {
      this.clients.delete(client);
    }
  }

  unsubscribe(client: WsClient, taskId: string): void {
    client.subscribedTasks.delete(taskId);
  }

  private resolveWorkspaceFromTaskId(taskId: string): string | null {
    if (this.taskWorkspaceCache.has(taskId)) {
      return this.taskWorkspaceCache.get(taskId) ?? null;
    }
    if (!this.db) return null;
    try {
      const row = this.db.raw
        .query(
          "SELECT r.workspace_id FROM tasks t JOIN repositories r ON t.repo_id = r.id WHERE t.id = ?"
        )
        .get(taskId) as { workspace_id: string } | undefined;
      const workspaceId = row?.workspace_id ?? null;
      this.taskWorkspaceCache.set(taskId, workspaceId);
      return workspaceId;
    } catch (err) {
      console.warn(`[BroadcastHub] Failed to resolve workspace for task ${taskId}:`, err);
      return null;
    }
  }

  private resolveWorkspaceFromRepoId(repoId: string): string | null {
    if (this.repoWorkspaceCache.has(repoId)) {
      return this.repoWorkspaceCache.get(repoId) ?? null;
    }
    if (!this.db) return null;
    try {
      const row = this.db.raw
        .query("SELECT workspace_id FROM repositories WHERE id = ?")
        .get(repoId) as { workspace_id: string } | undefined;
      const workspaceId = row?.workspace_id ?? null;
      this.repoWorkspaceCache.set(repoId, workspaceId);
      return workspaceId;
    } catch (err) {
      console.warn(`[BroadcastHub] Failed to resolve workspace for repo ${repoId}:`, err);
      return null;
    }
  }

  private getWorkspaceIdForMessage(message: WsServerMessage): string | null {
    if ("taskId" in message && message.taskId) {
      return this.resolveWorkspaceFromTaskId(message.taskId);
    }
    if (message.type === "task_created" || message.type === "task_updated") {
      if (message.task?.repoId) {
        return this.resolveWorkspaceFromRepoId(message.task.repoId);
      }
    }
    if (message.type === "repo_updated") {
      if (message.repo?.workspaceId) {
        return message.repo.workspaceId;
      }
    }
    if (message.type === "run_updated") {
      if (message.run?.taskId) {
        return this.resolveWorkspaceFromTaskId(message.run.taskId);
      }
    }
    return null;
  }

  /** Broadcast to all connected clients */
  broadcastAll(message: WsServerMessage): void {
    this.notifyObservers(message);
    const msgWorkspaceId = this.getWorkspaceIdForMessage(message);
    const data = redactSecrets(JSON.stringify(message));
    for (const client of this.clients) {
      if (canReceive(client, msgWorkspaceId)) {
        try {
          client.ws.send(data);
        } catch {
          // Client disconnected
          this.clients.delete(client);
        }
      }
    }
  }

  /** Broadcast to clients subscribed to a specific task */
  broadcastToTask(taskId: string, message: WsServerMessage): void {
    this.notifyObservers(message);
    const msgWorkspaceId = this.getWorkspaceIdForMessage(message);
    const data = redactSecrets(JSON.stringify(message));
    for (const client of this.clients) {
      if (client.subscribedTasks.has(taskId) && canReceive(client, msgWorkspaceId)) {
        try {
          client.ws.send(data);
        } catch {
          this.clients.delete(client);
        }
      }
    }
  }

  /**
   * Enqueue a log line for batched delivery. Logs are flushed every LOG_BATCH_MS
   * as a single `agent_logs_batch` message (or `agent_log` when only 1 item).
   */
  batchLog(
    taskId: string,
    runId: string,
    stream: LogStream,
    content: string,
    timestamp: string
  ): void {
    const batch = this.logBatches.get(taskId) ?? [];
    batch.push({ runId, stream, content, timestamp });
    this.logBatches.set(taskId, batch);

    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => this.flushLogBatches(), LOG_BATCH_MS);
    }
  }

  batchLive(
    taskId: string,
    runId: string,
    part: { partId: string; partType: "text" | "reasoning"; text: string; done: boolean }
  ): void {
    const parts = this.liveParts.get(taskId) ?? new Map<string, LivePartMessage>();
    parts.set(part.partId, { runId, ...part });
    this.liveParts.set(taskId, parts);
    // A finished part goes out at once: it is the last word, and the log line follows it.
    if (part.done) {
      this.flushLive();
      return;
    }
    if (!this.liveTimer) this.liveTimer = setTimeout(() => this.flushLive(), LIVE_BATCH_MS);
  }

  private flushLive(): void {
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    const pending = this.liveParts;
    this.liveParts = new Map();
    for (const [taskId, parts] of pending) {
      for (const part of parts.values()) {
        this.broadcastToTask(taskId, { type: "agent_live_text", taskId, ...part });
      }
    }
  }

  /** Flush any pending log batches immediately (e.g. on task completion). */
  flushLogs(taskId: string): void {
    const batch = this.logBatches.get(taskId);
    if (!batch || batch.length === 0) return;
    this.logBatches.delete(taskId);
    this.sendBatch(taskId, batch);
    // If all batches are empty, cancel the pending timer
    if (this.logBatches.size === 0 && this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
  }

  private flushLogBatches(): void {
    this.batchTimer = null;
    for (const [taskId, logs] of this.logBatches) {
      this.sendBatch(taskId, logs);
    }
    this.logBatches.clear();
  }

  private sendBatch(
    taskId: string,
    logs: Array<{ runId: string; stream: LogStream; content: string; timestamp: string }>
  ): void {
    if (logs.length === 0) return;
    if (logs.length === 1) {
      this.broadcastToTask(taskId, {
        type: "agent_log",
        runId: logs[0].runId,
        taskId,
        stream: logs[0].stream,
        content: logs[0].content,
        timestamp: logs[0].timestamp,
      });
    } else {
      this.broadcastToTask(taskId, { type: "agent_logs_batch", taskId, logs });
    }
  }
}
