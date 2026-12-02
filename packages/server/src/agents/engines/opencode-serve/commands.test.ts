import { describe, expect, it } from "bun:test";
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import { dispatchServePrompt, parseSlashPrompt } from "./commands";

describe("parseSlashPrompt", () => {
  it("detects bare /compact, slash commands with arguments, and normal prompts", () => {
    expect(parseSlashPrompt("/compact")).toEqual({ kind: "compact" });
    expect(parseSlashPrompt("  /compact \n")).toEqual({ kind: "compact" });
    expect(parseSlashPrompt("/review src/app.ts")).toEqual({
      kind: "command",
      name: "review",
      args: "src/app.ts",
    });
    expect(parseSlashPrompt("/plan:check")).toEqual({
      kind: "command",
      name: "plan:check",
      args: "",
    });
    // `/compact foo` is treated as a command candidate rather than bare /compact.
    expect(parseSlashPrompt("/compact focus on auth")).toEqual({
      kind: "command",
      name: "compact",
      args: "focus on auth",
    });
    expect(parseSlashPrompt("please fix tests")).toEqual({ kind: "prompt" });
    expect(parseSlashPrompt("/ not a command")).toEqual({ kind: "prompt" });
  });
});

describe("dispatchServePrompt", () => {
  it("routes bare /compact to client.session.summarize with model when present", async () => {
    const summarizeCalls: unknown[] = [];
    const promptCalls: unknown[] = [];
    const client = {
      session: {
        summarize: async (body: unknown) => {
          summarizeCalls.push(body);
          return { data: true };
        },
        promptAsync: async (body: unknown) => {
          promptCalls.push(body);
          return { data: undefined };
        },
      },
    } as unknown as OpencodeClient;

    const result = await dispatchServePrompt({
      client,
      sessionID: "ses_1",
      prompt: " /compact ",
      model: { providerID: "anthropic", modelID: "sonnet" },
    });
    expect(result).toEqual({ kind: "compacted" });
    expect(summarizeCalls).toEqual([
      { sessionID: "ses_1", providerID: "anthropic", modelID: "sonnet", auto: false },
    ]);
    expect(promptCalls).toEqual([]);
  });

  it("routes bare /compact cleanly when model is omitted", async () => {
    const summarizeCalls: unknown[] = [];
    const client = {
      session: {
        summarize: async (body: unknown) => {
          summarizeCalls.push(body);
          return { data: true };
        },
        promptAsync: async () => ({ data: undefined }),
      },
    } as unknown as OpencodeClient;

    const result = await dispatchServePrompt({
      client,
      sessionID: "ses_1",
      prompt: "/compact",
    });
    expect(result).toEqual({ kind: "compacted" });
    expect(summarizeCalls).toEqual([{ sessionID: "ses_1", auto: false }]);
  });

  it("routes matched slash commands to client.session.command without blocking on completion", async () => {
    const commandCalls: unknown[] = [];
    const promptCalls: unknown[] = [];
    let finishCommand!: () => void;
    const client = {
      command: {
        list: async () => ({ data: [{ name: "review" }, { name: "test" }] }),
      },
      session: {
        command: async (body: unknown) => {
          commandCalls.push(body);
          await new Promise<void>((resolve) => {
            finishCommand = resolve;
          });
          return { data: {} };
        },
        promptAsync: async (body: unknown) => {
          promptCalls.push(body);
          return { data: undefined };
        },
      },
    } as unknown as OpencodeClient;

    const result = await dispatchServePrompt({
      client,
      sessionID: "ses_1",
      prompt: "/review --staged",
      model: { providerID: "openai", modelID: "gpt-5" },
      variant: "high",
    });
    expect(result.kind).toBe("command");
    if (result.kind !== "command") throw new Error("expected command");
    expect(result.name).toBe("review");
    // Flush microtask so `session.command` has been invoked.
    await Promise.resolve();
    expect(commandCalls).toEqual([
      {
        sessionID: "ses_1",
        command: "review",
        arguments: "--staged",
        model: "openai/gpt-5",
        variant: "high",
      },
    ]);
    expect(promptCalls).toEqual([]);
    finishCommand();
    await result.pending;
  });

  it("falls back to promptAsync when a slash command is not in command.list or command.list fails", async () => {
    const promptCalls: unknown[] = [];
    const client = {
      command: {
        list: async () => ({ data: [{ name: "review" }] }),
      },
      session: {
        command: async () => {
          throw new Error("should not be called");
        },
        promptAsync: async (body: unknown) => {
          promptCalls.push(body);
          return { data: undefined };
        },
      },
    } as unknown as OpencodeClient;

    const result = await dispatchServePrompt({
      client,
      sessionID: "ses_1",
      prompt: "/unknown arg",
      model: { providerID: "openai", modelID: "gpt-5" },
    });
    expect(result).toEqual({ kind: "prompt" });
    expect(promptCalls).toEqual([
      {
        sessionID: "ses_1",
        model: { providerID: "openai", modelID: "gpt-5" },
        parts: [{ type: "text", text: "/unknown arg" }],
      },
    ]);
  });

  it("propagates errors from session.summarize and session.command", async () => {
    const client = {
      command: {
        list: async () => ({ data: [{ name: "boom" }] }),
      },
      session: {
        summarize: async () => ({ error: { name: "BadRequest" } }),
        command: async () => ({ error: { name: "CommandError" } }),
        promptAsync: async () => ({ data: undefined }),
      },
    } as unknown as OpencodeClient;

    await expect(
      dispatchServePrompt({ client, sessionID: "ses_1", prompt: "/compact" })
    ).rejects.toThrow(/compact/i);

    const cmd = await dispatchServePrompt({ client, sessionID: "ses_1", prompt: "/boom" });
    expect(cmd.kind).toBe("command");
    if (cmd.kind === "command") {
      await expect(cmd.pending).rejects.toThrow(/\/boom/);
    }
  });
});
