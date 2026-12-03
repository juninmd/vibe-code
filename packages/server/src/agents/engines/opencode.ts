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
import { humanizeOpenCodeError } from "./opencode-errors";
import { probeOpenCodeBinary } from "./opencode-serve/probe";
import type { ServeStarter } from "./opencode-serve/process";
import { runServeTurn, type ServeTurnInput } from "./opencode-serve/run";
import {
  extractApplyPatchFiles,
  isOpenCodeCommandFailed,
  isOpenCodeToolInterrupted,
  unwrapNativeReadOutput,
} from "./opencode-tool-normalizer";

// Maps raw tool names to readable labels and extracts the most useful arg
function humanizeToolCall(tool: string, input: Record<string, unknown>): string {
  const t = tool.toLowerCase();
  const path = str(input.filePath ?? input.path ?? input.file_path ?? input.file ?? input.filename);
  const cmd = str(input.command ?? input.cmd);
  const query = str(input.query ?? input.pattern ?? input.glob ?? input.search);
  const url = str(input.url);

  if (t.includes("read") || t === "view_file" || t === "cat") return `  Reading ${path || "file"}`;
  if (t.includes("write") || t.includes("create_file") || t === "touch")
    return `  Writing ${path || "file"}`;
  if (t.includes("edit") || t.includes("str_replace") || t.includes("patch"))
    return `  Editing ${path || "file"}`;
  if (t.includes("delete") || t.includes("remove_file")) return `  Deleting ${path || "file"}`;
  if (t.includes("move") || t.includes("rename")) return `  Moving ${path || "file"}`;
  if (t === "bash" || t.includes("run_command") || t.includes("execute") || t.includes("shell"))
    return `  Running: ${cmd || "(command)"}`;
  if (t.includes("list") || t.includes("ls") || t.includes("directory"))
    return `  Listing ${path || "directory"}`;
  if (t.includes("grep") || t.includes("search") || t.includes("find") || t.includes("glob"))
    return `  Searching ${query ? `"${query}"` : ""}${path ? ` in ${path}` : ""}`;
  if (t.includes("web") || t.includes("browser") || t.includes("fetch"))
    return `  Fetching ${url || "URL"}`;
  if (t.includes("git")) return `  Git: ${cmd || t}`;

  const readable = tool.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const detail = path || cmd || query || url;
  return `  ${readable}${detail ? `: ${detail}` : ""}`;
}

function humanizeToolResult(tool: string, output: unknown): string | null {
  if (output == null) return null;
  const t = tool.toLowerCase();
  const text = typeof output === "string" ? output : JSON.stringify(output);
  const lines = text.split("\n").filter((l) => l.trim()).length;
  const preview = text.slice(0, 120).replace(/\n/g, " ").trim();

  if (t === "bash" || t.includes("run_command") || t.includes("execute")) {
    if (!text.trim()) return "    Command completed with no output";
    return `    Command output: ${preview}${text.length > 120 ? ` ... (${lines} lines)` : ""}`;
  }
  if (t.includes("read") || t === "view_file") {
    return `    Read ${lines} non-empty line${lines !== 1 ? "s" : ""}`;
  }
  if (t.includes("search") || t.includes("grep") || t.includes("glob")) {
    return `    Found ${lines} match${lines !== 1 ? "es" : ""}`;
  }
  if (
    t.includes("write") ||
    t.includes("edit") ||
    t.includes("create") ||
    t.includes("str_replace")
  ) {
    return "    File saved";
  }
  if (t.includes("web") || t.includes("fetch")) {
    return `    Fetched ${lines} non-empty line${lines !== 1 ? "s" : ""}`;
  }
  if (text.length <= 80) return `    ${preview}`;
  return null;
}

function str(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Error) return v.message;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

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
const REJECTED_BY_OPERATOR = /user rejected permission/i;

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

export interface OpenCodeAccumulators {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached: number;
  input_cost: number;
  output_cost: number;
  total_cost: number;
  /** Optional part-ID set used to deduplicate repeated step-finish events. */
  seenStepIds?: Set<string>;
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
    const results: AgentEvent[] = [];
    const jsonObjects: string[] = [];

    // Skip empty lines
    const trimmed = line.trim();
    if (!trimmed) return results;

    // Try to extract multiple JSON objects from the line using brace counting
    let braceCount = 0;
    let inString = false;
    let escaped = false;
    let start = -1;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }

      if (char === '"') {
        inString = true;
        continue;
      }

      if (char === "{") {
        if (braceCount === 0) start = i;
        braceCount++;
      } else if (char === "}") {
        braceCount--;
        if (braceCount === 0 && start !== -1) {
          jsonObjects.push(line.slice(start, i + 1));
          start = -1;
        }
      }
    }

    // If nothing was found via brace counting, try treating as plain text
    if (jsonObjects.length === 0) {
      if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
        // Skip known non-content lines
        if (
          trimmed.startsWith("INFO") ||
          trimmed.startsWith("DEBUG") ||
          trimmed.startsWith("TRACE") ||
          trimmed.startsWith("WARN") ||
          trimmed.startsWith("[") ||
          trimmed.includes("model loaded") ||
          trimmed.includes("initialized")
        ) {
          return results;
        }
        results.push({ type: "log", stream: "stdout", content: trimmed });
      }
      return results;
    }

    for (const jsonStr of jsonObjects) {
      try {
        const raw = JSON.parse(jsonStr) as Record<string, unknown>;
        // OpenCode run emits sessionID on text/tool/step events as well as session events.
        // Keep processing the event so capturing the conversation never drops its text.
        const nested = (raw.part ?? raw.data ?? {}) as Record<string, unknown>;
        const embeddedSession =
          raw.sessionID ?? raw.sessionId ?? nested.sessionID ?? nested.sessionId;
        if (typeof embeddedSession === "string" && embeddedSession) {
          results.push({ type: "session", sessionId: embeddedSession });
        }

        // Handle JSON-RPC 2.0 style messages
        if (raw.jsonrpc === "2.0" && raw.method) {
          const method = String(raw.method);
          const params = (raw.params ?? {}) as Record<string, unknown>;

          if (method === "session/started" || method === "session/resumed") {
            const sessionId = String(params.sessionId ?? params.id ?? "");
            if (sessionId) {
              results.push({ type: "session", sessionId });
              results.push({
                type: "log",
                stream: "system",
                content: `[opencode] session: ${sessionId}`,
              });
            }
            continue;
          }

          if (method === "tool/use") {
            const toolName = String(params.tool ?? "unknown");
            const callId = String(params.callId ?? params.id ?? "");
            results.push({
              type: "tool_use",
              toolUse: {
                toolId: callId,
                toolName,
                parameters: (params.input ?? {}) as Record<string, unknown>,
              },
            });
            results.push({
              type: "log",
              stream: "stdout",
              content: humanizeToolCall(toolName, (params.input ?? {}) as Record<string, unknown>),
            });
            continue;
          }

          if (method === "tool/result" || method === "tool/completed") {
            const callId = String(params.callId ?? params.id ?? "");
            const output = params.output ?? params.result ?? "";
            const status = params.error ? "error" : "success";
            results.push({
              type: "tool_result",
              toolResult: { toolId: callId, output: String(output), status },
            });
            continue;
          }

          if (method === "cost" || method === "usage") {
            const costStats = params as Record<string, unknown>;
            if (costStats.total_tokens || costStats.input_tokens || costStats.output_tokens) {
              if (accumulators) {
                accumulators.total_tokens = Math.max(
                  accumulators.total_tokens,
                  Number(costStats.total_tokens ?? 0)
                );
                accumulators.input_tokens = Math.max(
                  accumulators.input_tokens,
                  Number(costStats.input_tokens ?? 0)
                );
                accumulators.output_tokens = Math.max(
                  accumulators.output_tokens,
                  Number(costStats.output_tokens ?? 0)
                );
                accumulators.cached = Math.max(accumulators.cached, Number(costStats.cached ?? 0));
                accumulators.input_cost = Math.max(
                  accumulators.input_cost,
                  Number(costStats.input ?? 0)
                );
                accumulators.output_cost = Math.max(
                  accumulators.output_cost,
                  Number(costStats.output ?? 0)
                );
                accumulators.total_cost = Math.max(
                  accumulators.total_cost,
                  Number(costStats.total ?? 0)
                );
                results.push({
                  type: "cost",
                  costStats: {
                    total_tokens: accumulators.total_tokens,
                    input_tokens: accumulators.input_tokens,
                    output_tokens: accumulators.output_tokens,
                    cached: accumulators.cached || undefined,
                    input: accumulators.input_cost,
                    output: accumulators.output_cost,
                    total: accumulators.total_cost,
                  },
                });
              } else {
                results.push({ type: "cost", costStats: costStats as AgentEvent["costStats"] });
              }
            }
            continue;
          }

          if (method === "error" || method === "tool/error") {
            const msg = str(params.message ?? params.error ?? "Unknown error");
            results.push({ type: "log", stream: "stderr", content: `[opencode] ${msg}` });
            results.push({ type: "error", content: msg });
            continue;
          }

          // Log other methods as system info
          results.push({ type: "log", stream: "system", content: `[opencode] ${method}` });
          continue;
        }

        // Handle direct message format with type field
        const eventType = String(raw.type ?? raw.event ?? "");
        const part = (raw.part ?? raw.data ?? raw.message ?? raw) as Record<string, unknown>;

        // session events
        if (eventType === "session" || part.type === "session") {
          const sessionId = String(
            raw.sessionID ?? raw.sessionId ?? part.sessionID ?? part.sessionId ?? part.id ?? ""
          );
          if (sessionId) {
            results.push({ type: "session", sessionId });
            results.push({
              type: "log",
              stream: "system",
              content: `[opencode] session: ${sessionId}`,
            });
          }
          continue;
        }

        // cost events
        if (eventType === "cost" || part.type === "cost" || raw.total_tokens) {
          const costStats = (raw.costStats ?? raw.usage ?? raw) as Record<string, unknown>;
          if (costStats.total_tokens || costStats.input_tokens || costStats.output_tokens) {
            if (accumulators) {
              accumulators.total_tokens = Math.max(
                accumulators.total_tokens,
                Number(costStats.total_tokens ?? 0)
              );
              accumulators.input_tokens = Math.max(
                accumulators.input_tokens,
                Number(costStats.input_tokens ?? 0)
              );
              accumulators.output_tokens = Math.max(
                accumulators.output_tokens,
                Number(costStats.output_tokens ?? 0)
              );
              accumulators.cached = Math.max(accumulators.cached, Number(costStats.cached ?? 0));
              accumulators.input_cost = Math.max(
                accumulators.input_cost,
                Number(costStats.input ?? 0)
              );
              accumulators.output_cost = Math.max(
                accumulators.output_cost,
                Number(costStats.output ?? 0)
              );
              accumulators.total_cost = Math.max(
                accumulators.total_cost,
                Number(costStats.total ?? 0)
              );
              results.push({
                type: "cost",
                costStats: {
                  total_tokens: accumulators.total_tokens,
                  input_tokens: accumulators.input_tokens,
                  output_tokens: accumulators.output_tokens,
                  cached: accumulators.cached || undefined,
                  input: accumulators.input_cost,
                  output: accumulators.output_cost,
                  total: accumulators.total_cost,
                },
              });
            } else {
              results.push({ type: "cost", costStats: costStats as AgentEvent["costStats"] });
            }
          }
          continue;
        }

        // text content
        if (
          (eventType === "text" || eventType === "content" || part.type === "text") &&
          (part.text || part.content || part.message)
        ) {
          const text = String(part.text ?? part.content ?? part.message ?? "");
          if (text.trim()) {
            results.push({ type: "log", stream: "stdout", content: text });
          }
          continue;
        }

        // tool_use events
        if (
          eventType === "tool_use" ||
          eventType === "tool" ||
          part.type === "tool" ||
          part.type === "tool_use" ||
          part.type === "tool_call" ||
          part.type === "function_call"
        ) {
          const toolName = String(part.tool ?? part.name ?? part.function ?? "unknown");
          const callId = String(part.callId ?? part.callID ?? part.id ?? part.call_id ?? "");
          const state = (part.state ?? part.arguments ?? part.input ?? {}) as Record<
            string,
            unknown
          >;
          const status = String(part.status ?? state.status ?? "calling");
          const input = state.input ?? state.arguments ?? state ?? part;
          const output = state.output ?? part.output ?? part.result;
          const error = state.error ?? part.error;

          if (
            status === "calling" ||
            status === "pending" ||
            status === "running" ||
            !status ||
            status === "active"
          ) {
            results.push({
              type: "tool_use",
              toolUse: { toolId: callId, toolName, parameters: input as Record<string, unknown> },
            });
            const label = humanizeToolCall(toolName, input as Record<string, unknown>);
            results.push({ type: "status", content: label });
            results.push({ type: "log", stream: "stdout", content: label });
          } else if (status === "completed" || status === "success" || status === "done") {
            const metadata = (state.metadata ?? part.metadata ?? {}) as Record<string, unknown>;
            const rawExit = metadata.exitCode ?? metadata.exit;
            const exit =
              typeof rawExit === "number" && Number.isFinite(rawExit) ? rawExit : undefined;
            // OpenCode reports a shell command as completed whatever its exit code.
            const commandFailed = isOpenCodeCommandFailed(toolName, metadata);
            const inputRecord = (input ?? {}) as Record<string, unknown>;
            const patchFiles =
              toolName.toLowerCase() === "apply_patch" ? extractApplyPatchFiles(metadata) : [];
            const labelInput =
              patchFiles.length > 0 && !str(inputRecord.filePath ?? inputRecord.path)
                ? {
                    ...inputRecord,
                    filePath:
                      patchFiles.length === 1
                        ? patchFiles[0].path
                        : `${patchFiles[0].path} (+${patchFiles.length - 1} more)`,
                  }
                : inputRecord;
            const callLabel = humanizeToolCall(toolName, labelInput);
            const label = humanizeToolResult(toolName, output);
            const rawOutput = typeof output === "string" ? output : JSON.stringify(output ?? "");
            const normalizedOutput =
              toolName.toLowerCase() === "read" && typeof output === "string"
                ? unwrapNativeReadOutput(rawOutput)
                : rawOutput;

            results.push({ type: "log", stream: "stdout", content: callLabel });
            results.push({
              type: "tool_result",
              toolResult: {
                toolId: callId,
                output: normalizedOutput,
                status: error || commandFailed ? "error" : "success",
                toolName,
                parameters: inputRecord,
                ...(exit !== undefined ? { exitCode: exit } : {}),
              },
            });
            if (label) results.push({ type: "log", stream: "stdout", content: label });

            if (commandFailed && exit !== undefined) {
              results.push({
                type: "log",
                stream: "stderr",
                content: `  Command exited with code ${exit}`,
              });
            }
          } else if (status === "failed" || status === "error" || error) {
            const metadata = (state.metadata ?? part.metadata ?? {}) as Record<string, unknown>;
            const msg = error
              ? typeof error === "string"
                ? error
                : humanizeOpenCodeError(error)
              : String(part.errorMessage ?? "Failed");
            const interrupted = isOpenCodeToolInterrupted(toolName, msg, metadata);
            const toolOutput =
              interrupted && !isOpenCodeToolInterrupted(toolName, msg) ? "Tool interrupted" : msg;
            results.push({
              type: "tool_result",
              toolResult: {
                toolId: callId,
                output: toolOutput,
                status: "error",
                toolName,
                parameters: input as Record<string, unknown>,
              },
            });
            if (REJECTED_BY_OPERATOR.test(msg)) {
              // A refusal is the operator's decision, not a harness error: keep it in the work log.
              results.push({
                type: "log",
                stream: "stdout",
                content: humanizeToolCall(toolName, input as Record<string, unknown>),
              });
              results.push({ type: "log", stream: "stdout", content: "    Recusado por você" });
            } else {
              results.push({
                type: "log",
                stream: "stderr",
                content: `  Error in ${toolName}: ${msg}`,
              });
            }
          }
          continue;
        }

        // thinking / reasoning events
        if (
          (eventType === "thinking" ||
            eventType === "reasoning" ||
            part.type === "thinking" ||
            part.type === "thought" ||
            part.type === "reasoning") &&
          (part.text || part.content || part.thought)
        ) {
          results.push({ type: "status", content: "Thinking..." });
          const thought = String(part.text ?? part.content ?? part.thought ?? "");
          if (thought.trim() && thought.length < 500) {
            results.push({ type: "log", stream: "stdout", content: `💭 ${thought}` });
          }
          continue;
        }

        // step events
        if (
          eventType === "step_start" ||
          eventType === "step-start" ||
          part.type === "step_start" ||
          part.type === "step-start"
        ) {
          results.push({ type: "status", content: "Working..." });
          continue;
        }
        if (
          eventType === "step_finish" ||
          eventType === "step-finish" ||
          part.type === "step_finish" ||
          part.type === "step-finish"
        ) {
          const stepId = typeof part.id === "string" && part.id ? part.id : undefined;
          if (accumulators && stepId) {
            if (!accumulators.seenStepIds) accumulators.seenStepIds = new Set<string>();
            if (accumulators.seenStepIds.has(stepId)) continue;
            accumulators.seenStepIds.add(stepId);
          }

          const tokens = (part.tokens ?? part.usage ?? raw) as {
            input?: number;
            output?: number;
            reasoning?: number;
            total?: number;
            cache?: { read?: number; write?: number };
          };
          const input = Number(tokens?.input ?? 0);
          const output = Number(tokens?.output ?? 0);
          const reasoning = Number(tokens?.reasoning ?? 0);
          const effectiveOutput = output + reasoning;
          const cacheRead = Number(tokens?.cache?.read ?? 0);
          const cacheWrite = Number(tokens?.cache?.write ?? 0);
          const total = Number(tokens?.total ?? input + effectiveOutput);

          // cost in USD for this step
          const stepCostUsd = Number(part.cost ?? 0);
          const stepCostMicro = Math.round(stepCostUsd * 1_000_000);

          // split cost proportional to input vs output tokens
          const stepTotalTokens = input + effectiveOutput;
          const inputRatio = stepTotalTokens > 0 ? input / stepTotalTokens : 0.5;
          const stepInputCost = Math.round(stepCostMicro * inputRatio);
          const stepOutputCost = stepCostMicro - stepInputCost;

          if (accumulators) {
            accumulators.input_tokens += input;
            accumulators.output_tokens += effectiveOutput;
            accumulators.total_tokens += total;
            accumulators.cached += cacheRead;
            accumulators.input_cost += stepInputCost;
            accumulators.output_cost += stepOutputCost;
            accumulators.total_cost += stepCostMicro;

            results.push({
              type: "cost",
              costStats: {
                total_tokens: accumulators.total_tokens,
                input_tokens: accumulators.input_tokens,
                output_tokens: accumulators.output_tokens,
                cached: accumulators.cached || undefined,
                input: accumulators.input_cost,
                output: accumulators.output_cost,
                total: accumulators.total_cost,
              },
            });
          } else {
            // fallback if no accumulator (e.g. standard tests)
            if (input || effectiveOutput || cacheRead || cacheWrite || total) {
              results.push({
                type: "cost",
                costStats: {
                  total_tokens: total,
                  input_tokens: input,
                  output_tokens: effectiveOutput,
                  cached: cacheRead || undefined,
                  input: stepInputCost || undefined,
                  output: stepOutputCost || undefined,
                  total: stepCostMicro || undefined,
                },
              });
            }
          }

          if (input || effectiveOutput || cacheRead || cacheWrite || total) {
            const cacheNote =
              cacheRead || cacheWrite
                ? `  (cache r:${cacheRead.toLocaleString("en-US")} w:${cacheWrite.toLocaleString("en-US")})`
                : "";
            results.push({
              type: "log",
              stream: "system",
              content: `  tokens in:${input.toLocaleString("en-US")} out:${effectiveOutput.toLocaleString("en-US")}${cacheNote}`,
            });
          }
          continue;
        }

        // error events
        if (eventType === "error" || part.type === "error" || raw.error) {
          const msg = humanizeOpenCodeError(raw.error ?? part.error ?? part);
          results.push({ type: "log", stream: "stderr", content: msg });
          results.push({ type: "error", content: msg });
          continue;
        }

        // question / confirmation events
        if (
          eventType === "question" ||
          part.type === "question" ||
          eventType === "confirm" ||
          part.type === "confirm" ||
          part.type === "approval"
        ) {
          const msg = String(part.text ?? part.content ?? part.message ?? "Waiting for input...");
          results.push({ type: "status", content: "Awaiting input..." });
          results.push({ type: "log", stream: "stdout", content: `\n[?] ${msg}` });
          continue;
        }

        // progress / status events
        if (
          eventType === "progress" ||
          part.type === "progress" ||
          eventType === "status" ||
          part.type === "status"
        ) {
          const msg = String(part.message ?? part.text ?? part.content ?? "Working...");
          results.push({ type: "status", content: msg });
          results.push({ type: "log", stream: "system", content: `  ${msg}` });
          continue;
        }

        // message / log events
        if (eventType === "message" || eventType === "log" || part.type === "log") {
          const msg = String(part.message ?? part.text ?? part.content ?? JSON.stringify(raw));
          if (msg.trim()) {
            const stream = String(part.level ?? part.severity ?? "").toLowerCase();
            results.push({
              type: "log",
              stream: stream === "error" || stream === "warn" ? "stderr" : "stdout",
              content: msg,
            });
          }
          continue;
        }

        // unknown event — try to extract useful text
        const content = part.content ?? part.text ?? part.message ?? raw.content;
        if (typeof content === "string" && content.trim()) {
          results.push({ type: "log", stream: "stdout", content: content });
        }
      } catch {
        // Not valid JSON or couldn't parse — emit as raw text
        const trimmed = jsonStr.trim();
        if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
          results.push({ type: "log", stream: "stdout", content: trimmed });
        }
      }
    }
    return results;
  }
}
