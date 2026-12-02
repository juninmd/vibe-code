// Inspired by T3 Code OpenCodeRuntime::loadOpenCodeCommands & adapter::submitPrompt

import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { ModelSlug } from "./catalog";

export const COMMAND_LIST_TIMEOUT_MS = 10_000;

export type ParsedSlashPrompt =
  | { kind: "compact" }
  | { kind: "command"; name: string; args: string }
  | { kind: "prompt" };

export interface DispatchServePromptInput {
  client: OpencodeClient;
  sessionID: string;
  prompt: string;
  model?: ModelSlug;
  variant?: string;
  signal?: AbortSignal;
  commandListTimeoutMs?: number;
}

export type DispatchServePromptResult =
  | { kind: "compacted" }
  | { kind: "command"; name: string; pending: Promise<void> }
  | { kind: "prompt" };

const SLASH_COMMAND_PATTERN = /^\/([A-Za-z0-9_.:-]+)(?:\s+([\s\S]*))?$/;

/** Classifies a prompt as bare `/compact`, a slash command candidate, or a normal text prompt. */
export function parseSlashPrompt(prompt: string): ParsedSlashPrompt {
  const trimmed = prompt.trim();
  if (trimmed === "/compact") return { kind: "compact" };
  const match = SLASH_COMMAND_PATTERN.exec(trimmed);
  if (!match) return { kind: "prompt" };
  return { kind: "command", name: match[1], args: (match[2] ?? "").trim() };
}

async function listNativeCommands(
  client: OpencodeClient,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ReadonlySet<string>> {
  if (signal?.aborted || typeof client.command?.list !== "function") return new Set();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortResolve: ((value: "aborted") => void) | undefined;
  const onAbort = () => abortResolve?.("aborted");

  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
    timer.unref?.();
  });
  const aborted = new Promise<"aborted">((resolve) => {
    abortResolve = resolve;
    signal?.addEventListener("abort", onAbort, { once: true });
  });

  try {
    const request = client.command.list().catch(() => "error" as const);
    const outcome = await Promise.race([request, timeout, aborted]);
    if (outcome === "timeout" || outcome === "aborted" || outcome === "error") {
      return new Set();
    }
    const response = outcome as { error?: unknown; data?: Array<{ name?: unknown }> };
    if (response.error || !Array.isArray(response.data)) return new Set();
    const names = new Set<string>();
    for (const entry of response.data) {
      if (typeof entry?.name === "string" && entry.name.trim()) {
        names.add(entry.name.trim());
      }
    }
    return names;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Dispatches a turn prompt through the right OpenCode Serve endpoint:
 * - Bare `/compact` triggers `client.session.summarize` directly.
 * - `/<name> [args]` matching `client.command.list()` invokes `client.session.command` off-loop
 *   (because `session.command` resolves only after generation finishes while SSE carries events).
 * - Everything else sends `client.session.promptAsync`.
 */
export async function dispatchServePrompt(
  input: DispatchServePromptInput
): Promise<DispatchServePromptResult> {
  const { client, sessionID, prompt, model, variant, signal } = input;
  const parsed = parseSlashPrompt(prompt);

  if (parsed.kind === "compact" && typeof client.session?.summarize === "function") {
    const summarized = await client.session.summarize({
      sessionID,
      ...(model ? { providerID: model.providerID, modelID: model.modelID } : {}),
      auto: false,
    });
    if (summarized?.error) {
      throw new Error(`OpenCode failed to compact session: ${JSON.stringify(summarized.error)}`);
    }
    return { kind: "compacted" };
  }

  if (parsed.kind === "command" && typeof client.session?.command === "function") {
    const commands = await listNativeCommands(
      client,
      input.commandListTimeoutMs ?? COMMAND_LIST_TIMEOUT_MS,
      signal
    );
    if (commands.has(parsed.name)) {
      const pending = Promise.resolve()
        .then(() =>
          client.session.command({
            sessionID,
            command: parsed.name,
            arguments: parsed.args,
            ...(model ? { model: `${model.providerID}/${model.modelID}` } : {}),
            ...(variant ? { variant } : {}),
          })
        )
        .then((response) => {
          if (response?.error) {
            throw new Error(
              `OpenCode command /${parsed.name} failed: ${JSON.stringify(response.error)}`
            );
          }
        });
      // Prevent unhandled rejections if the turn settles via SSE before the caller attaches.
      pending.catch(() => {});
      return { kind: "command", name: parsed.name, pending };
    }
  }

  const sent = await client.session.promptAsync({
    sessionID,
    ...(model ? { model } : {}),
    ...(variant ? { variant } : {}),
    parts: [{ type: "text", text: prompt }],
  });
  if (sent?.error) {
    throw new Error(`OpenCode rejected the prompt: ${JSON.stringify(sent.error)}`);
  }
  return { kind: "prompt" };
}
