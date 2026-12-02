// Inspired by T3 Code OpenCodeServerLedger

import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

const ENTRY_DIRECTORY = "opencode-servers";
const ENTRY_FILE_RE = /^\d+\.json$/;
const DEFAULT_STOP_POLL_INTERVAL_MS = 50;
const DEFAULT_STOP_POLL_ATTEMPTS = 40;
const DARWIN_PS_TIMEOUT_MS = 5_000;

const ProcessIdentitySchema = z.object({
  pid: z.number().int().positive(),
  startTime: z.string().min(1),
});

export type ProcessIdentity = z.infer<typeof ProcessIdentitySchema>;

export const OpenCodeServerLedgerEntrySchema = z.object({
  version: z.literal(1),
  pgid: z.number().int().positive(),
  pid: z.number().int().positive(),
  startTime: z.string().min(1),
  command: z.string(),
  args: z.array(z.string()).optional(),
  port: z.number().int().nonnegative(),
  stateDir: z.string().min(1),
  owner: ProcessIdentitySchema,
});

export type OpenCodeServerLedgerEntry = z.infer<typeof OpenCodeServerLedgerEntrySchema>;

export interface ObservedProcess {
  readonly pid: number;
  readonly pgid: number;
  readonly startTime: string;
  readonly command: string;
  readonly zombie: boolean;
}

export interface TrackServerInput {
  readonly pid: number;
  readonly pgid?: number;
  readonly port: number;
  readonly command?: string;
  readonly args: readonly string[];
}

export interface TrackedServerHandle {
  forget(): Promise<void>;
}

export interface OpenCodeServerLedger {
  track(server: TrackServerInput): Promise<TrackedServerHandle>;
  reapOrphans(): Promise<number>;
}

export interface OpenCodeServerLedgerDeps {
  readonly platform?: NodeJS.Platform;
  readonly ownerPid?: number;
  readonly observe?: (pid: number) => Promise<ObservedProcess | undefined>;
  readonly observeGroup?: (pgid: number) => Promise<ObservedProcess[]>;
  readonly signalGroup?: (pgid: number, signal: NodeJS.Signals) => void;
  readonly groupExists?: (pgid: number) => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly stopPollIntervalMs?: number;
  readonly stopPollAttempts?: number;
  readonly log?: {
    info?(message: string, meta?: Record<string, unknown>): void;
    warn?(message: string, meta?: Record<string, unknown>): void;
  };
}

// `ps lstart` requires C locale and UTC for stable date formatting.
const DARWIN_PS_LINE_RE =
  /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\w{3} \w{3} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4})\s+(.*)$/;

/** Parse `/proc/<pid>/stat` into process state, pgid, and kernel startTime (field 22). */
export function parseLinuxProcStat(
  stat: string
): { readonly pgid: number; readonly startTime: string; readonly zombie: boolean } | undefined {
  const closeParen = stat.lastIndexOf(")");
  if (closeParen < 0) return undefined;
  const fields = stat
    .slice(closeParen + 2)
    .trim()
    .split(/\s+/);
  // After `comm)`: [0]=state, [1]=ppid, [2]=pgrp, ..., [19]=starttime.
  const state = fields[0];
  const pgid = Number(fields[2]);
  const startTime = fields[19];
  if (!state || !Number.isSafeInteger(pgid) || pgid <= 0 || !startTime) return undefined;
  return { pgid, startTime, zombie: state === "Z" };
}

/** Parse macOS `ps -ww -o pid=,pgid=,stat=,lstart=,args=` output (C locale, UTC). */
export function parseDarwinPsOutput(output: string): ObservedProcess[] {
  const parsed: ObservedProcess[] = [];
  for (const line of output.split("\n")) {
    const match = DARWIN_PS_LINE_RE.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const pgid = Number(match[2]);
    const stat = match[3];
    const startTime = match[4];
    const command = match[5];
    if (
      !Number.isSafeInteger(pid) ||
      !Number.isSafeInteger(pgid) ||
      !stat ||
      !startTime ||
      command === undefined
    ) {
      continue;
    }
    parsed.push({
      pid,
      pgid,
      zombie: stat.startsWith("Z"),
      startTime,
      command: command.trimEnd(),
    });
  }
  return parsed;
}

/**
 * A wrapper's forked child keeps the wrapper's executable name until exec, while the
 * `serve` arguments survive either way.
 */
export function matchesServeArgs(command: string, args: readonly string[]): boolean {
  if (args.length === 0) return false;
  const joined = args.join(" ");
  return command === joined || command.endsWith(` ${joined}`);
}

async function writeFileAtomically(filePath: string, contents: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tempPath, contents, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function observeLinux(
  pid: number,
  filterGroup?: number
): Promise<ObservedProcess | undefined> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const parsed = parseLinuxProcStat(stat);
    if (!parsed) return undefined;
    if (filterGroup !== undefined && parsed.pgid !== filterGroup) return undefined;
    const rawCmdline = await readFile(`/proc/${pid}/cmdline`, "utf8");
    const command = rawCmdline.replace(/\0$/, "").replaceAll("\0", " ");
    return {
      pid,
      pgid: parsed.pgid,
      startTime: parsed.startTime,
      command,
      zombie: parsed.zombie,
    };
  } catch {
    return undefined;
  }
}

async function runDarwinPs(selection: readonly string[]): Promise<ObservedProcess[]> {
  let proc: ReturnType<typeof Bun.spawn> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    proc = Bun.spawn(["/bin/ps", "-ww", "-o", "pid=,pgid=,stat=,lstart=,args=", ...selection], {
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), DARWIN_PS_TIMEOUT_MS);
    });
    const exited = await Promise.race([proc.exited.then(() => "done" as const), timeout]);
    if (exited === "timeout") {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      return [];
    }
    if (proc.exitCode !== 0 || !proc.stdout || typeof proc.stdout === "number") return [];
    const output = await new Response(proc.stdout).text();
    return parseDarwinPsOutput(output);
  } catch {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function defaultSignalGroup(pgid: number, signal: NodeJS.Signals): void {
  if (pgid <= 0) return;
  try {
    process.kill(-pgid, signal);
  } catch {
    // Process group already gone or not killable.
  }
}

function defaultGroupExists(pgid: number): boolean {
  if (pgid <= 0) return false;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== "ESRCH";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const NOOP_HANDLE: TrackedServerHandle = {
  async forget() {},
};

/**
 * Tracks local detached `opencode serve` process groups on disk so a restarted
 * vibe-code process can safely reap orphans left by a crash or OOMKill without
 * ever signaling a recycled PID or another live vibe-code instance's server.
 */
export function createOpenCodeServerLedger(
  stateDir: string,
  deps: OpenCodeServerLedgerDeps = {}
): OpenCodeServerLedger {
  const platform = deps.platform ?? process.platform;
  const recordable = platform === "linux" || platform === "darwin";
  const directory = join(stateDir, ENTRY_DIRECTORY);
  const ownerPid = deps.ownerPid ?? process.pid;
  const signalGroup = deps.signalGroup ?? defaultSignalGroup;
  const groupExists = deps.groupExists ?? defaultGroupExists;
  const sleep = deps.sleep ?? defaultSleep;
  const stopPollIntervalMs = deps.stopPollIntervalMs ?? DEFAULT_STOP_POLL_INTERVAL_MS;
  const stopPollAttempts = deps.stopPollAttempts ?? DEFAULT_STOP_POLL_ATTEMPTS;

  const observe =
    deps.observe ??
    (async (pid: number): Promise<ObservedProcess | undefined> => {
      if (platform === "linux") return observeLinux(pid);
      if (platform === "darwin") {
        const rows = await runDarwinPs(["-p", String(pid)]);
        return rows.find((candidate) => candidate.pid === pid);
      }
      return undefined;
    });

  const observeGroup =
    deps.observeGroup ??
    (async (pgid: number): Promise<ObservedProcess[]> => {
      if (platform === "linux") {
        let names: string[];
        try {
          names = await readdir("/proc");
        } catch {
          return [];
        }
        const pids = names.filter((name) => /^\d+$/.test(name)).map(Number);
        const found: ObservedProcess[] = [];
        const batchSize = 16;
        for (let i = 0; i < pids.length; i += batchSize) {
          const batch = await Promise.all(
            pids.slice(i, i + batchSize).map((pid) => observeLinux(pid, pgid))
          );
          for (const entry of batch) {
            if (entry) found.push(entry);
          }
        }
        return found;
      }
      if (platform === "darwin") {
        const rows = await runDarwinPs(["-A"]);
        return rows.filter((candidate) => candidate.pgid === pgid);
      }
      return [];
    });

  let cachedOwner: Promise<ProcessIdentity | undefined> | undefined;
  const resolveOwner = (): Promise<ProcessIdentity | undefined> => {
    if (!cachedOwner) {
      cachedOwner = observe(ownerPid).then((observed) =>
        observed && !observed.zombie ? { pid: ownerPid, startTime: observed.startTime } : undefined
      );
    }
    return cachedOwner;
  };

  const isIdentityRunning = async (identity: ProcessIdentity): Promise<boolean> => {
    const observed = await observe(identity.pid);
    return observed !== undefined && !observed.zombie && observed.startTime === identity.startTime;
  };

  const track = async (server: TrackServerInput): Promise<TrackedServerHandle> => {
    if (!recordable) return NOOP_HANDLE;
    try {
      const pgid = server.pgid ?? server.pid;
      const [owner, direct] = await Promise.all([resolveOwner(), observe(server.pid)]);
      const members =
        direct !== undefined && !direct.zombie && direct.pgid === pgid
          ? [direct]
          : (await observeGroup(pgid)).filter((candidate) => !candidate.zombie);
      const member =
        members.find((candidate) => matchesServeArgs(candidate.command, server.args)) ?? members[0];

      if (!owner || !member) {
        if (groupExists(pgid)) {
          deps.log?.warn?.(
            "Could not record OpenCode server in ledger; it may survive if vibe-code crashes",
            { pid: server.pid, pgid, port: server.port }
          );
        }
        return NOOP_HANDLE;
      }

      const entryPath = join(directory, `${pgid}.json`);
      const entry: OpenCodeServerLedgerEntry = {
        version: 1,
        pgid,
        pid: member.pid,
        startTime: member.startTime,
        command: member.command || server.command || "",
        args: [...server.args],
        port: server.port,
        stateDir,
        owner,
      };
      await writeFileAtomically(entryPath, JSON.stringify(entry));
      let forgotten = false;
      return {
        async forget() {
          if (forgotten) return;
          forgotten = true;
          try {
            await rm(entryPath, { force: true });
          } catch (error) {
            deps.log?.warn?.("Could not remove OpenCode server ledger entry", {
              entryPath,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      };
    } catch (error) {
      deps.log?.warn?.("Could not record OpenCode server in ledger", {
        error: error instanceof Error ? error.message : String(error),
      });
      return NOOP_HANDLE;
    }
  };

  const stopOrphan = async (entry: OpenCodeServerLedgerEntry): Promise<boolean> => {
    const observed = await observe(entry.pid);
    if (
      observed === undefined ||
      observed.zombie ||
      observed.startTime !== entry.startTime ||
      observed.pgid !== entry.pgid ||
      (observed.command !== entry.command &&
        (entry.args === undefined || !matchesServeArgs(observed.command, entry.args)))
    ) {
      return false;
    }
    deps.log?.info?.("Stopping orphaned OpenCode server left by a previous vibe-code process", {
      pid: entry.pid,
      pgid: entry.pgid,
      port: entry.port,
    });
    signalGroup(entry.pgid, "SIGTERM");
    for (let attempt = 0; attempt < stopPollAttempts && groupExists(entry.pgid); attempt++) {
      await sleep(stopPollIntervalMs);
    }
    // The group stayed occupied throughout, so its pgid could not have been reused.
    if (groupExists(entry.pgid)) {
      signalGroup(entry.pgid, "SIGKILL");
    }
    return true;
  };

  const reapEntry = async (entryPath: string): Promise<boolean> => {
    try {
      const raw = await readFile(entryPath, "utf8");
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        await rm(entryPath, { force: true });
        return false;
      }
      const parsed = OpenCodeServerLedgerEntrySchema.safeParse(json);
      let stopped = false;
      if (parsed.success && parsed.data.stateDir === stateDir) {
        if (await isIdentityRunning(parsed.data.owner)) {
          return false;
        }
        stopped = await stopOrphan(parsed.data);
      }
      await rm(entryPath, { force: true });
      return stopped;
    } catch (error) {
      deps.log?.warn?.("Could not clean up OpenCode server ledger entry", {
        entryPath,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  };

  const reapOrphans = async (): Promise<number> => {
    if (!recordable) return 0;
    let names: string[];
    try {
      names = await readdir(directory);
    } catch {
      return 0;
    }
    const entryPaths = names
      .filter((name) => ENTRY_FILE_RE.test(name))
      .map((name) => join(directory, name));
    const results = await Promise.all(entryPaths.map((entryPath) => reapEntry(entryPath)));
    return results.filter(Boolean).length;
  };

  return { track, reapOrphans };
}
