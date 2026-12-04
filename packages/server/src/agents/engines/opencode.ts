import { existsSync, type Stats, statSync } from "node:fs";
import { delimiter, dirname, extname, join } from "node:path";
import type { SkillPayload } from "@vibe-code/shared";
import type { Subprocess } from "bun";
import { agentProcessEnv } from "../../utils/agent-env";
import { processDirEnv } from "../../utils/process-dir-env";
import { killProcessTree } from "../../utils/process-tree";
import type { AgentEngine, AgentEvent, EngineOptions } from "../engine";
import {
  getOpenCodeProviderSettings,
  isLiteLLMModel,
  LITELLM_PROVIDER_ID,
  openCodeProviderLaunch,
} from "../opencode-providers";
import { type BlockedArgs, filterCustomArgs } from "./blocked-args";
import { getHeartbeatIntervalMs, withHeartbeat } from "./heartbeat";
import {
  type OpenCodeAccumulators,
  parseOpenCodeLine,
  stringifyOpenCodeValue as str,
} from "./opencode-parser";
import { probeOpenCodeBinary } from "./opencode-serve/probe";
import type { ServeStarter } from "./opencode-serve/process";
import { runServeTurn, type ServeTurnInput } from "./opencode-serve/run";

export type { OpenCodeAccumulators } from "./opencode-parser";

// Filter/humanize stderr — return null to suppress, or a string to show.
export function humanizeStderr(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // JSON structured logs
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const level = str(obj.level ?? obj.severity ?? "").toLowerCase();
    const msg = str(obj.message ?? obj.msg ?? obj.text ?? obj.error ?? obj);
    if (level === "debug" || level === "trace" || level === "verbose") return null;
    if (
      msg.includes("session") ||
      msg.includes("provider") ||
      msg.includes("model loaded") ||
      msg.includes("initialized") ||
      msg.includes("cleanup")
    )
      return null;
    if (msg) return msg;
    return null;
  } catch {
    /* not JSON */
  }

  // Common debug prefixes
  if (
    trimmed.startsWith("DEBUG") ||
    trimmed.startsWith("TRACE") ||
    trimmed.match(/^\d{4}-\d{2}-\d{2}T.*\[DEBUG\]/) ||
    trimmed.match(/^\[debug\]/i) ||
    trimmed.match(/^INF\s/) ||
    trimmed.startsWith("DBG")
  )
    return null;

  // OpenCode structured log: INFO  <ISO-date> +<ms>ms service=<name> ...
  const infoMatch = trimmed.match(/^INFO\s+\S+\s+\+\d+ms\s+service=(\S+)\s+(.*)/);
  if (infoMatch) {
    const service = infoMatch[1];
    const rest = infoMatch[2];
    if (service === "llm") {
      const m = rest.match(/modelID=(\S+)/);
      if (m) return `  Using model: ${m[1]}`;
    }
    if (service === "tools") {
      const m = rest.match(/tool=(\S+)/);
      if (m) return `  Tool: ${m[1]}`;
    }
    return null;
  }

  // WARN/ERROR structured lines
  const warnMatch = trimmed.match(/^(WARN|ERROR)\s+\S+\s+\+\d+ms\s+service=\S+\s+(.*)/);
  if (warnMatch) {
    const msg = warnMatch[2].replace(/\w+=\S+\s*/g, "").trim();
    if (msg) return `[${warnMatch[1]}] ${msg}`;
    return null;
  }

  return trimmed;
}

/**
 * Default model for OpenCode when no model is specified.
 * GitHub Models works in the local/free deployment with GITHUB_TOKEN.
 */
export const DEFAULT_OPENCODE_MODEL = "auto-free";

export const OPENCODE_FALLBACK_MODELS = [DEFAULT_OPENCODE_MODEL];

/** OpenCode's tool error when the operator refused the call. */

export type OpencodePermission = Record<string, string | Record<string, string>>;

/** `.env` files hold secrets: unattended runs never read them, supervised runs ask first. */
function envFileRule(action: "ask" | "deny"): Record<string, string> {
  return { "*": "allow", "*.env": action, "*.env.*": action, "*.env.example": "allow" };
}

/** Permissions for non-interactive runs (the agent never waits on a prompt). */
export const OPENCODE_RUN_PERMISSION: OpencodePermission = {
  "*": "allow",
  question: "allow",
  plan_enter: "allow",
  plan_exit: "allow",
  read: envFileRule("deny"),
};

/**
 * Supervised sessions ask before changing or reaching outside the workspace. Order
 * matters: OpenCode applies the last matching rule, so the catch-all comes first.
 */
export const OPENCODE_SUPERVISED_PERMISSION: OpencodePermission = {
  ...OPENCODE_RUN_PERMISSION,
  read: envFileRule("ask"),
  edit: "ask",
  bash: "ask",
  webfetch: "ask",
  external_directory: "ask",
};

export function isFreeOpencodeModel(model: string): boolean {
  return model === DEFAULT_OPENCODE_MODEL || model.endsWith("-free");
}

/**
 * Deployments that must only expose free models set VIBE_OPENCODE_FREE_ONLY=true.
 * Otherwise every model the configured providers offer (OpenCode Go, LiteLLM,
 * `opencode auth login` providers) is selectable, like in Claude Code.
 */
export function freeModelsOnly(env: Record<string, string | undefined> = process.env): boolean {
  return env.VIBE_OPENCODE_FREE_ONLY === "true";
}

/** `provider/model#effort` → model + OpenCode `--variant`. */
export function splitModelVariant(model: string): { model: string; variant?: string } {
  const [base, variant] = model.split("#");
  return variant ? { model: base, variant } : { model: base };
}

const MODEL_LIST_TIMEOUT_MS = 10_000;

async function waitForModelsProcess(proc: Subprocess): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const timedOut = new Promise<"timeout">((resolve) => {
    timeout = setTimeout(() => resolve("timeout"), MODEL_LIST_TIMEOUT_MS);
  });
  const result = await Promise.race([proc.exited.then(() => "done" as const), timedOut]);
  if (timeout) clearTimeout(timeout);
  if (result === "timeout") {
    proc.kill();
    return false;
  }
  return proc.exitCode === 0;
}

// Why: Windows batch `%*` argv forwarding does not preserve newlines, so the
// `opencode.cmd` npm shim truncates multi-line prompts at the first \n before
// dispatching to the JS entrypoint. Spawning the bundled native opencode.exe
// directly skips cmd.exe entirely and lets full argv (incl. newlines) through.
function opencodeWindowsPackageCandidates(arch: NodeJS.Architecture): string[] {
  if (arch === "arm64")
    return ["opencode-windows-arm64", "opencode-windows-x64", "opencode-windows-x64-baseline"];
  return ["opencode-windows-x64", "opencode-windows-x64-baseline", "opencode-windows-arm64"];
}

type StatFn = (p: string) => Stats | null;
const defaultStat: StatFn = (p) => {
  try {
    return statSync(p);
  } catch {
    return null;
  }
};

export function resolveOpencodeNativeFromShim(
  shimPath: string,
  arch: NodeJS.Architecture = process.arch,
  stat: StatFn = defaultStat
): string | null {
  if (extname(shimPath).toLowerCase() !== ".cmd") return null;
  const prefix = dirname(shimPath);
  // OpenCode v2's @opencode/cli package bundles its executable directly.
  const bundled = join(prefix, "node_modules", "@opencode", "cli", "bin", "opencode.exe");
  if (stat(bundled)) return bundled;

  for (const pkg of opencodeWindowsPackageCandidates(arch)) {
    const candidate = join(
      prefix,
      "node_modules",
      "opencode-ai",
      "node_modules",
      pkg,
      "bin",
      "opencode.exe"
    );
    if (stat(candidate)) return candidate;
  }
  return null;
}

export function findOnPath(executable: string): string | null {
  const pathVar = process.env.PATH ?? process.env.Path ?? "";
  const exts =
    process.platform === "win32" ? (process.env.PATHEXT || ".CMD;.EXE;.BAT").split(";") : [""];
  for (const dir of pathVar.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, executable + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Flags whose presence in user-supplied extra args would break daemon↔opencode
// communication or override required workdir/session pinning.
export const OPENCODE_BLOCKED_ARGS: BlockedArgs = {
  "--format": "with-value",
  "--dir": "with-value",
  "--session": "with-value",
  "--model": "with-value",
};

export function resolveOpencodeBinary(): string {
  if (process.platform !== "win32") return "opencode";
  const shim = findOnPath("opencode");
  if (!shim) return "opencode";
  const native = resolveOpencodeNativeFromShim(shim);
  return native ?? shim;
}

function emptyAccumulators(): OpenCodeAccumulators {
  return {
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    cached: 0,
    input_cost: 0,
    output_cost: 0,
    total_cost: 0,
    seenStepIds: new Set<string>(),
  };
}

/** `serve` (default) drives `opencode serve` through the SDK; `cli` keeps `opencode run`. */
export function opencodeTransport(env: Record<string, string | undefined> = process.env) {
  return env.VIBE_OPENCODE_TRANSPORT === "cli" ? "cli" : "serve";
}

const generationCache = new Map<string, Promise<"v1" | "v2" | null>>();

/**
 * OpenCode 2.x moved its HTTP API under `/api` and changed the event envelope,
 * while the serve transport speaks the 1.x protocol. A 2.x CLI therefore runs
 * through `opencode run` (which works for both) instead of failing every turn
 * with "OpenCode did not create a session".
 */
export function useServeTransport(
  configured: "serve" | "cli",
  generation: "v1" | "v2" | null
): boolean {
  return configured === "serve" && generation !== "v2";
}

export async function serveTransportUsable(binary: string, env = process.env): Promise<boolean> {
  if (!generationCache.has(binary)) {
    generationCache.set(
      binary,
      probeOpenCodeBinary(binary, { env }).then(
        (probed) => probed.generation,
        () => null
      )
    );
  }
  return useServeTransport("serve", (await generationCache.get(binary)) ?? null);
}
/** Test seam: forget a probed generation. */
export function resetServeTransportProbe(): void {
  generationCache.clear();
}

export class OpenCodeEngine implements AgentEngine {
  name = "opencode";
  binaryName = "opencode";
  displayName = "OpenCode";
  supportsResume = true;
  private processes = new Map<string, Subprocess>();

  /** Heartbeat interval (ms). Overridable in tests via constructor arg or VIBE_CODE_HEARTBEAT_MS. */
  protected heartbeatIntervalMs: number;

  constructor(
    heartbeatIntervalMs?: number,
    /** Where `opencode serve` runs; defaults to a loopback process (the AgentRunner picks local or a pod per turn). */
    private readonly serveStart?: ServeStarter
  ) {
    this.heartbeatIntervalMs = heartbeatIntervalMs ?? getHeartbeatIntervalMs();
  }

  /**
   * Writes opencode.json with permissions pre-configured for non-interactive mode.
   * This is now a no-op as the config is isolated during execute.
   */
  async prepareWorkdir(_workdir: string, _skills: SkillPayload): Promise<string[]> {
    return [];
  }

  /**
   * Returns the CLI command arguments to spawn.
   * Override in tests to inject a fake subprocess.
   * Prompt is sent via stdin to avoid Windows command-line length limits.
   */
  protected buildCommandArgs(model: string, _workdir: string, resumeSessionId?: string): string[] {
    const args = [resolveOpencodeBinary(), "run", "--format", "json"];
    if (model) {
      const selected = splitModelVariant(model);
      args.push("--model", selected.model);
      if (selected.variant) args.push("--variant", selected.variant);
    }
    // Bun.spawn sets cwd; OpenCode v2 does not accept --dir on `run`.
    if (resumeSessionId) args.push("--session", resumeSessionId);
    // Operator escape hatch: extra flags via env, with protocol-critical
    // flags filtered out (ported from multica's filterCustomArgs).
    const extra = (process.env.VIBE_OPENCODE_EXTRA_ARGS || "")
      .split(/\s+/)
      .filter((s) => s.length > 0);
    if (extra.length) {
      const safe = filterCustomArgs(extra, OPENCODE_BLOCKED_ARGS, (flag) =>
        console.warn(
          `[opencode] dropping protocol-critical flag from VIBE_OPENCODE_EXTRA_ARGS: ${flag}`
        )
      );
      args.push(...safe);
    }
    return args;
  }

  private async runVersionProbe(timeoutMs = 10_000): Promise<{ ok: boolean; line: string | null }> {
    try {
      const proc = Bun.spawn([resolveOpencodeBinary(), "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (proc.pid) void killProcessTree(proc.pid).catch(() => {});
      }, timeoutMs);
      try {
        await proc.exited;
      } finally {
        clearTimeout(timer);
      }
      if (timedOut || proc.exitCode !== 0) return { ok: false, line: null };
      const text = proc.stdout ? await new Response(proc.stdout).text() : "";
      const line = text.trim().split("\n")[0] || null;
      return { ok: true, line };
    } catch {
      return { ok: false, line: null };
    }
  }

  async isAvailable(): Promise<boolean> {
    return (await this.runVersionProbe()).ok;
  }

  async getVersion(): Promise<string | null> {
    return (await this.runVersionProbe()).line;
  }

  async selectFreeModel(): Promise<string> {
    try {
      const binary = resolveOpencodeBinary();
      const proc = Bun.spawn([binary, "models"], { stdout: "pipe", stderr: "pipe" });
      await proc.exited;
      if (proc.exitCode === 0) {
        const text = await new Response(proc.stdout).text();
        const models = text
          .split("\n")
          .map((m) => m.trim())
          .filter(Boolean);
        const free = models.filter(isFreeOpencodeModel).filter((m) => m !== DEFAULT_OPENCODE_MODEL);
        if (free.length > 0) {
          const chosen = free[Math.floor(Math.random() * free.length)];
          return chosen;
        }
      }
    } catch (e) {
      console.warn("[opencode] Failed to query local free models, falling back to auto-free", e);
    }
    return DEFAULT_OPENCODE_MODEL;
  }

  async listModels(): Promise<string[]> {
    const models = new Set<string>();
    const launch = await openCodeProviderLaunch({ discoverModels: true }).catch(() => null);
    // LiteLLM and custom providers declared in the inline config.
    const declared = (launch?.config.provider ?? {}) as Record<string, { models?: object }>;
    for (const [providerId, provider] of Object.entries(declared)) {
      for (const id of Object.keys(provider.models ?? {})) models.add(`${providerId}/${id}`);
    }

    try {
      const binary = resolveOpencodeBinary();
      const proc = Bun.spawn([binary, "models"], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...agentProcessEnv(), ...(launch?.env ?? {}) },
      });
      if (await waitForModelsProcess(proc)) {
        const text = await new Response(proc.stdout).text();
        for (const model of text
          .split("\n")
          .map((m) => m.trim())
          .filter((m) => m.includes("/"))) {
          models.add(model);
        }
      }
    } catch (err) {
      console.warn("[opencode] Failed to list CLI models", err);
    }

    for (const model of OPENCODE_FALLBACK_MODELS) models.add(model);
    const all = Array.from(models);
    return freeModelsOnly() ? all.filter(isFreeOpencodeModel) : all;
  }

  async *execute(
    prompt: string,
    workdir: string,
    options: EngineOptions
  ): AsyncGenerator<AgentEvent> {
    let model = options.model ?? DEFAULT_OPENCODE_MODEL;
    if (model === "auto-free") {
      model = await this.selectFreeModel();
    }
    yield {
      type: "log",
      stream: "system",
      content: `[opencode] Starting in ${workdir} (model: ${model})`,
    };

    // Inline config overlay (OPENCODE_CONFIG_CONTENT): permissions, MCP, the
    // LiteLLM provider and vibe-code's skill catalog. It is merged on top of the
    // user's global config and the repository's own opencode.json, so the
    // official skill locations (.opencode/skills, .claude/skills,
    // .agents/skills, ~/.config/opencode/skills) keep working.
    const supervisedWanted = options.permissionMode === "supervised" && !!options.decidePermission;
    const serve =
      opencodeTransport() === "serve" && (await serveTransportUsable(resolveOpencodeBinary()));
    if (opencodeTransport() === "serve" && !serve) {
      yield {
        type: "log",
        stream: "system",
        content:
          "[opencode] CLI 2.x detected: the serve transport speaks 1.x, so this turn uses `opencode run`.",
      };
    }
    const supervised = supervisedWanted && serve;
    if (options.permissionMode === "supervised" && !supervised) {
      yield {
        type: "log",
        stream: "stderr",
        content: "[opencode] approvals need the serve transport; this turn runs with full access.",
      };
    }
    const permission = supervised ? OPENCODE_SUPERVISED_PERMISSION : OPENCODE_RUN_PERMISSION;
    if (supervised) {
      yield {
        type: "log",
        stream: "system",
        content: "[opencode] supervised: edits, commands and web fetches wait for your approval",
      };
    }
    const providerSettings = getOpenCodeProviderSettings();
    const launch = await openCodeProviderLaunch(
      {
        model,
        permission,
        mcp: options.mcpServers,
        skillDirs: options.skillDirs,
        litellmKey: options.litellmKey,
        litellmBaseUrl: options.litellmBaseUrl,
      },
      providerSettings
    );
    if (
      isLiteLLMModel(model) &&
      !(launch.config.provider as Record<string, unknown> | undefined)?.[LITELLM_PROVIDER_ID]
    ) {
      yield {
        type: "log",
        stream: "stderr",
        content:
          "[opencode] LiteLLM model selected but the gateway has no API key. Configure it in Settings → Providers.",
      };
    }

    const nativeEnv: Record<string, string> = {};
    if (options.nativeApiKeys?.anthropic)
      nativeEnv.ANTHROPIC_API_KEY = options.nativeApiKeys.anthropic;
    if (options.nativeApiKeys?.openai) nativeEnv.OPENAI_API_KEY = options.nativeApiKeys.openai;
    if (options.nativeApiKeys?.gemini) {
      nativeEnv.GEMINI_API_KEY = options.nativeApiKeys.gemini;
      nativeEnv.GOOGLE_GENERATIVE_AI_API_KEY = options.nativeApiKeys.gemini;
    }

    const processEnv = {
      ...agentProcessEnv(),
      NODE_ENV: "development",
      // Belt-and-suspenders auto-allow (complements opencode.json) — ported
      // from multica's daemon: this works even if opencode.json is missing.
      OPENCODE_PERMISSION: JSON.stringify(permission),
      ...nativeEnv,
      ...launch.env,
      ...options.env,
      // OpenCode resolves the project from $PWD, not from the process cwd.
      ...processDirEnv(workdir),
    };

    if (serve) {
      const accumulators = emptyAccumulators();
      yield* withHeartbeat(
        this.runServe({
          prompt,
          workdir,
          binary: resolveOpencodeBinary(),
          env: processEnv,
          model,
          resumeSessionId: options.resumeSessionId,
          signal: options.signal,
          parse: (line) => this.parseLine(JSON.stringify(line), accumulators),
          decide: supervised ? options.decidePermission : undefined,
          ask: options.askQuestion
            ? (request) => options.askQuestion?.(request) ?? Promise.resolve(null)
            : undefined,
          start: this.serveStart,
        }),
        this.heartbeatIntervalMs,
        options.signal
      );
      return;
    }

    let proc: Subprocess | null = null;
    let stdoutTask: Promise<void> | null = null;
    let stderrTask: Promise<void> | null = null;
    let stdoutReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let stderrReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let heartbeatActive = true;

    try {
      const args = this.buildCommandArgs(model, workdir, options.resumeSessionId);
      yield { type: "log", stream: "system", content: `[opencode] running: ${args.join(" ")}` };

      proc = Bun.spawn(args, {
        cwd: workdir,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "pipe",
        env: processEnv,
      });

      // Send prompt via stdin, then close it to signal end of input
      if (proc.stdin && typeof proc.stdin !== "number") {
        try {
          const sink = proc.stdin as import("bun").FileSink;
          sink.write(prompt);
          sink.flush();
          sink.end();
        } catch {
          // stdin may already be closed
        }
      }

      if (process.platform === "win32") {
        // Close stdin immediately on Windows to send EOF — prevents deadlocks
        // while letting OpenCode know there's no more user input.
        try {
          if (proc.stdin && typeof proc.stdin !== "number") {
            (proc.stdin as any).end();
          }
        } catch {
          // stdin may already be closed
        }
        yield {
          type: "log",
          stream: "system",
          content: "[opencode] stdin closed (Windows: non-interactive mode)",
        };
      }

      if (options.runId) {
        // Kill any stale process for this runId before registering the new one
        const stale = this.processes.get(options.runId);
        if (stale) {
          try {
            stale.kill();
          } catch {
            /* best effort */
          }
        }
        this.processes.set(options.runId, proc);
      }
      if (options.signal) {
        options.signal.addEventListener("abort", () => {
          proc?.kill();
          void stdoutReader?.cancel().catch(() => {});
          void stderrReader?.cancel().catch(() => {});
          notify();
          if (options.runId) this.processes.delete(options.runId);
        });
      }

      // ─── Shared event queue ────────────────────────────────────────────────
      const queue: AgentEvent[] = [];
      let stdoutDone = false;
      let stderrDone = false;
      const waiting: { resolve: (() => void) | null } = { resolve: null };

      const notify = () => {
        if (waiting.resolve) {
          waiting.resolve();
          waiting.resolve = null;
        }
      };
      const push = (e: AgentEvent) => {
        queue.push(e);
        notify();
      };

      // Define accumulators inside the generator scope
      const accumulators = emptyAccumulators();

      // ─── Task 1: stream stdout ─────────────────────────────────────────────
      // OpenCode writes JSON lines to stdout. We parse each line in real-time.
      const pStdout = proc.stdout as any;
      stdoutTask = (async () => {
        const reader = pStdout.getReader();
        stdoutReader = reader;
        if (options.signal?.aborted) {
          await reader.cancel().catch(() => {});
        }
        const dec = new TextDecoder();
        let buf = "";
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.trim()) continue;
              for (const event of this.parseLine(line, accumulators)) push(event);
            }
          }
          if (buf.trim()) {
            for (const event of this.parseLine(buf, accumulators)) push(event);
          }
        } catch {
          // Reader was cancelled (e.g. child process keeping pipe open on Windows)
        } finally {
          try {
            reader.releaseLock();
          } catch {
            /* ignore */
          }
          stdoutReader = null;
          stdoutDone = true;
          notify();
        }
      })();

      // On Windows, child processes spawned by OpenCode (git, bash tools) inherit the
      // stdout pipe handle. After OpenCode exits its children may still hold the pipe
      // open, so the reader never reaches EOF. Cancel the reader after the process
      // exits + a short grace period so any final bytes are flushed first.
      const pStdoutReader = proc.stdout as any;
      proc.exited.then(async () => {
        await new Promise((r) => setTimeout(r, 1500));
        if (!stdoutDone) {
          try {
            const reader = pStdoutReader.getReader();
            await reader.cancel();
            reader.releaseLock();
          } catch {
            /* ignore */
          }
        }
      });

      // ─── Task 2: stream stderr ─────────────────────────────────────────────
      const pStderr = proc.stderr as any;
      stderrTask = (async () => {
        const reader = pStderr.getReader();
        stderrReader = reader;
        if (options.signal?.aborted) {
          await reader.cancel().catch(() => {});
        }
        const dec = new TextDecoder();
        let buf = "";
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";
            for (const line of lines) {
              const msg = humanizeStderr(line);
              if (msg) push({ type: "log", stream: "stderr", content: msg });
            }
          }
          const msg = humanizeStderr(buf);
          if (msg) push({ type: "log", stream: "stderr", content: msg });
        } catch {
          // Reader was cancelled
        } finally {
          try {
            reader.releaseLock();
          } catch {
            /* ignore */
          }
          stderrReader = null;
          stderrDone = true;
          notify();
        }
      })();

      // Same cancellation guard for stderr (child processes may hold it open on Windows).
      const pStderrReader = proc.stderr as any;
      proc.exited.then(async () => {
        await new Promise((r) => setTimeout(r, 1500));
        if (!stderrDone) {
          try {
            const reader = pStderrReader.getReader();
            await reader.cancel();
            reader.releaseLock();
          } catch {
            /* ignore */
          }
        }
      });

      // ─── Task 3: heartbeat ─────────────────────────────────────────────────
      // Emits a "still running" log every heartbeatIntervalMs.
      // Uses a separate flag so we can cancel it without waiting for the next tick.
      const allDone = () => stdoutDone && stderrDone;
      const startedAt = Date.now();
      const _heartbeatTask = (async () => {
        while (heartbeatActive && !allDone()) {
          await new Promise((r) => setTimeout(r, this.heartbeatIntervalMs));
          if (!heartbeatActive || allDone()) break;
          const secs = Math.round((Date.now() - startedAt) / 1000);
          const mins = Math.floor(secs / 60);
          const s = secs % 60;
          const elapsed = mins > 0 ? `${mins}m ${s}s` : `${s}s`;
          push({ type: "log", stream: "system", content: `  Still running... ${elapsed}` });
        }
      })();

      // ─── Main yield loop ───────────────────────────────────────────────────
      // Runs until BOTH stdout AND stderr reach EOF (which happens on process exit).
      while (true) {
        while (queue.length > 0) {
          // biome-ignore lint/style/noNonNullAssertion: length checked above
          yield queue.shift()!;
        }
        if (allDone() && queue.length === 0) break;
        if (options.signal?.aborted) break;

        await new Promise<void>((r) => {
          waiting.resolve = r;
        });
      }
    } finally {
      // Stop the heartbeat before awaiting — it might be sleeping for up to
      // heartbeatIntervalMs; we don't need to wait for it to wake up.
      heartbeatActive = false;
      if (options.signal?.aborted) {
        proc?.kill();
        const currentStdoutReader = stdoutReader as ReadableStreamDefaultReader<Uint8Array> | null;
        const currentStderrReader = stderrReader as ReadableStreamDefaultReader<Uint8Array> | null;
        void currentStdoutReader?.cancel().catch(() => {});
        void currentStderrReader?.cancel().catch(() => {});
      }
      if (stdoutTask || stderrTask) {
        await Promise.all([stdoutTask, stderrTask].filter(Boolean));
      }
      let exitCode = 0;
      if (proc) {
        exitCode = (await proc.exited) ?? 0;
      }

      if (options.runId) this.processes.delete(options.runId);

      if (proc && exitCode !== 0) {
        yield { type: "log", stream: "stderr", content: `[process] Exited with code ${exitCode}` };
      }
      yield { type: "complete", exitCode: exitCode ?? 0 };
    }
  }

  /** Test seam: replace the `opencode serve` turn. */
  protected runServe(input: ServeTurnInput): AsyncGenerator<AgentEvent> {
    return runServeTurn(input);
  }

  abort(runId: string): void {
    const proc = this.processes.get(runId);
    if (proc) {
      import("../../utils/process-tree").then(({ killProcessTree }) => {
        killProcessTree(proc.pid);
      });
      this.processes.delete(runId);
    }
  }

  sendInput(runId: string, input: string): boolean {
    const proc = this.processes.get(runId);
    if (!proc?.stdin || typeof proc.stdin === "number") return false;
    try {
      const sink = proc.stdin as import("bun").FileSink;
      sink.write(`${input}\n`);
      sink.flush();
      return true;
    } catch {
      return false;
    }
  }

  parseLine(line: string, accumulators?: OpenCodeAccumulators): AgentEvent[] {
    return parseOpenCodeLine(line, accumulators);
  }
}
