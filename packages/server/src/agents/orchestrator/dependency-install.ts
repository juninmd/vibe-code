import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { agentProcessEnv } from "../../utils/agent-env";

export interface InstallPlan {
  readonly command: string[];
  readonly lockfile: string;
}

/**
 * Reproducible installs only: a lockfile pins every transitive dependency.
 * Without one the install would resolve arbitrary versions (and run npm's
 * lifecycle scripts) before the agent even starts, so the caller skips it and
 * leaves the decision to the agent.
 *
 * Lifecycle scripts stay off (`--ignore-scripts`); Bun already refuses
 * `postinstall` for dependencies it does not trust.
 */
const PLANS: readonly InstallPlan[] = [
  { lockfile: "bun.lock", command: ["bun", "install", "--frozen-lockfile"] },
  { lockfile: "bun.lockb", command: ["bun", "install", "--frozen-lockfile"] },
  {
    lockfile: "pnpm-lock.yaml",
    command: ["pnpm", "install", "--frozen-lockfile", "--ignore-scripts"],
  },
  { lockfile: "package-lock.json", command: ["npm", "ci", "--ignore-scripts"] },
];

const WORKSPACE_MARKERS = ["pnpm-workspace.yaml", "lerna.json"];
const MANIFEST_FILE = "environment.json";
const READY_FILE = ".ready";
const versionCache = new Map<string, string>();

async function exists(path: string): Promise<boolean> {
  return access(path)
    .then(() => true)
    .catch(() => false);
}

export async function detectInstallPlan(wtPath: string): Promise<InstallPlan | null> {
  for (const plan of PLANS) {
    if (await exists(join(wtPath, plan.lockfile))) return plan;
  }
  return null;
}

/**
 * Monorepos symlink their workspace packages into `node_modules`. Sharing that
 * tree across worktrees would point the agent at another checkout's source, so
 * they only reuse the download cache.
 */
export async function isWorkspaceRepo(wtPath: string): Promise<boolean> {
  for (const marker of WORKSPACE_MARKERS) {
    if (await exists(join(wtPath, marker))) return true;
  }
  try {
    const pkg = JSON.parse(await readFile(join(wtPath, "package.json"), "utf8")) as {
      workspaces?: unknown;
    };
    return pkg.workspaces !== undefined;
  } catch {
    return false;
  }
}

/** Everything that changes what an environment contains takes part in the key. */
export interface EnvironmentKey {
  repoName: string;
  baseImage: string;
  lockfile: string;
  lockfileHash: string;
  packageManager: string;
  packageManagerVersion: string;
}

export interface EnvironmentOutcome {
  key: EnvironmentKey;
  keyHash: string;
  path: string;
  status: "ready" | "failed";
  reused: boolean;
  errorMessage?: string;
}

export interface EnvironmentManifest {
  key: EnvironmentKey;
  keyHash: string;
  path: string;
  status: "ready" | "failed";
  errorMessage?: string;
  createdAt: string;
  lastUsedAt: string;
}

function baseImage(): string {
  return process.env.VIBE_ENV_BASE_IMAGE || process.env.VIBE_K8S_RUNNER_IMAGE || "local";
}

function packageManagerVersion(manager: string): string {
  const cached = versionCache.get(manager);
  if (cached) return cached;
  try {
    const result = Bun.spawnSync([manager, "--version"], {
      stdout: "pipe",
      stderr: "ignore",
      env: agentProcessEnv(),
    });
    const output = result.stdout.toString().trim().split(/\s+/)[0] ?? "";
    const version = result.exitCode === 0 && output ? output : "unknown";
    versionCache.set(manager, version);
    return version;
  } catch {
    return "unknown";
  }
}

export async function environmentKey(
  wtPath: string,
  plan: InstallPlan,
  repoName: string
): Promise<{ key: EnvironmentKey; keyHash: string; legacyHash: string }> {
  const lockfile = await readFile(join(wtPath, plan.lockfile));
  const lockfileHash = createHash("sha256").update(lockfile).digest("hex").slice(0, 16);
  const manager = plan.command[0];
  const key: EnvironmentKey = {
    repoName,
    baseImage: baseImage(),
    lockfile: plan.lockfile,
    lockfileHash,
    packageManager: manager,
    packageManagerVersion: packageManagerVersion(manager),
  };
  const keyHash = createHash("sha256")
    .update(
      JSON.stringify([
        key.repoName,
        key.baseImage,
        key.lockfile,
        key.lockfileHash,
        key.packageManager,
        key.packageManagerVersion,
      ])
    )
    .digest("hex")
    .slice(0, 16);
  return { key, keyHash, legacyHash: lockfileHash };
}

/** Pure form of the directory decision; the caller also handles the legacy path. */
export function envDirFor(barePath: string, keyHash: string): string {
  return join(resolve(barePath), "vibe-deps", keyHash);
}

async function writeManifest(dir: string, outcome: EnvironmentOutcome): Promise<void> {
  const previous = await readFile(join(dir, MANIFEST_FILE), "utf8").catch(() => null);
  let createdAt = new Date().toISOString();
  if (previous) {
    try {
      createdAt = (JSON.parse(previous) as EnvironmentManifest).createdAt ?? createdAt;
    } catch {
      // Corrupt manifest: overwrite it.
    }
  }
  const manifest: EnvironmentManifest = {
    key: outcome.key,
    keyHash: outcome.keyHash,
    path: dir,
    status: outcome.status,
    errorMessage: outcome.errorMessage,
    createdAt,
    lastUsedAt: new Date().toISOString(),
  };
  await writeFile(join(dir, MANIFEST_FILE), JSON.stringify(manifest, null, 2), "utf8");
}

/**
 * The legacy directory used only the lockfile hash. If the new key is missing
 * and a complete legacy environment exists, adopt it (rename when possible).
 */
async function locateEnvDir(barePath: string, keyHash: string, legacy: string): Promise<string> {
  const next = envDirFor(barePath, keyHash);
  if (await exists(next)) return next;
  if (await exists(join(legacy, READY_FILE))) {
    try {
      await rename(legacy, next);
      return next;
    } catch {
      return legacy;
    }
  }
  return next;
}

function withCache(command: string[], cacheRoot: string): string[] {
  const [manager] = command;
  if (manager === "bun") return [...command, `--cache-dir=${join(cacheRoot, "bun")}`];
  if (manager === "pnpm") return [...command, "--store-dir", join(cacheRoot, "pnpm")];
  if (manager === "npm") return [...command, "--cache", join(cacheRoot, "npm")];
  return command;
}

async function linkNodeModules(wtPath: string, envDir: string): Promise<void> {
  const linkPath = join(wtPath, "node_modules");
  const tempLink = `${linkPath}.vibe-tmp`;
  await rm(tempLink, { recursive: true, force: true });
  // Create the link before removing the current tree: a platform that refuses
  // symlinks leaves this run with its own dependencies.
  await symlink(
    join(envDir, "node_modules"),
    tempLink,
    process.platform === "win32" ? "junction" : "dir"
  );
  await rm(linkPath, { recursive: true, force: true });
  await rename(tempLink, linkPath);
}

/** True when a complete environment for this key is already on the PVC. */
async function reuseEnv(wtPath: string, envDir: string): Promise<boolean> {
  if (!(await exists(join(envDir, READY_FILE))) || !(await exists(join(envDir, "node_modules")))) {
    return false;
  }
  await linkNodeModules(wtPath, envDir);
  return true;
}

/**
 * Moves the fresh `node_modules` into the PVC and links it back. A concurrent
 * run may win the same key: use its environment instead of failing.
 */
async function persistEnv(wtPath: string, envDir: string): Promise<boolean> {
  await mkdir(envDir, { recursive: true });
  if (!(await exists(join(envDir, READY_FILE)))) {
    await rm(join(envDir, "node_modules"), { recursive: true, force: true });
  }

  let ownsTree = false;
  try {
    await rename(join(wtPath, "node_modules"), join(envDir, "node_modules"));
    ownsTree = true;
    await writeFile(join(envDir, READY_FILE), "", "utf8");
  } catch {
    if (!(await exists(join(envDir, READY_FILE)))) return false;
  }

  try {
    await linkNodeModules(wtPath, envDir);
    return true;
  } catch {
    // A platform without directory links: keep this run's tree and leave the
    // shared environment for a platform that can use it.
    if (ownsTree) {
      await rename(join(envDir, "node_modules"), join(wtPath, "node_modules")).catch(() => {});
      await rm(join(envDir, READY_FILE), { force: true }).catch(() => {});
    }
    return false;
  }
}

export interface InstallOptions {
  /** Bare repository on the PVC; enables the shared environment and download cache. */
  barePath?: string;
  repoName?: string;
}

/**
 * Installs the repository dependencies before the agent starts. With a bare
 * repository on the PVC, the prepared `node_modules` is kept under it and
 * reused by the next worktree whose key (repo, base image, lockfile content,
 * package manager version) matches; the download cache lives beside it.
 *
 * Returns the environment used, or null when there is nothing to prepare
 * (no package.json/lockfile, a monorepo, or no PVC bare path).
 */
export async function installDependencies(
  wtPath: string,
  sysLog: (msg: string) => void,
  options: InstallOptions = {}
): Promise<EnvironmentOutcome | null> {
  if (!(await exists(join(wtPath, "package.json")))) return null;

  const plan = await detectInstallPlan(wtPath);
  if (!plan) {
    sysLog("No lockfile found; skipping automatic dependency installation.");
    return null;
  }

  const barePath = options.barePath && (await exists(options.barePath)) ? options.barePath : null;
  if (!barePath) {
    await runInstall(wtPath, plan, null, sysLog);
    return null;
  }

  const repoName = options.repoName ?? basename(resolve(barePath));
  const { key, keyHash, legacyHash } = await environmentKey(wtPath, plan, repoName);
  const legacy = join(resolve(barePath), "vibe-deps", `${plan.lockfile}-${legacyHash}`);

  let shared: string | null = null;
  try {
    if (!(await isWorkspaceRepo(wtPath))) {
      shared = await locateEnvDir(barePath, keyHash, legacy);
    }
  } catch {
    shared = null;
  }

  if (shared) {
    try {
      if (await reuseEnv(wtPath, shared)) {
        const outcome: EnvironmentOutcome = {
          key,
          keyHash,
          path: shared,
          status: "ready",
          reused: true,
        };
        await writeManifest(shared, outcome).catch(() => {});
        sysLog(`Reusing prepared dependencies from ${shared}`);
        return outcome;
      }
    } catch {
      // Fall through to a normal install.
    }
  }

  const cacheRoot = join(resolve(barePath), "vibe-deps", "cache");
  const installed = await runInstall(wtPath, plan, cacheRoot, sysLog);
  if (!installed.ok) {
    const outcome: EnvironmentOutcome | null = shared
      ? {
          key,
          keyHash,
          path: shared,
          status: "failed",
          reused: false,
          errorMessage: `install exited ${installed.exitCode}`,
        }
      : null;
    if (outcome && shared) await writeManifest(shared, outcome).catch(() => {});
    return outcome;
  }

  if (!shared) return null;
  try {
    if (!(await persistEnv(wtPath, shared))) {
      const outcome: EnvironmentOutcome = {
        key,
        keyHash,
        path: shared,
        status: "failed",
        reused: false,
        errorMessage: "could not persist the environment",
      };
      await writeManifest(shared, outcome).catch(() => {});
      return outcome;
    }
    const outcome: EnvironmentOutcome = {
      key,
      keyHash,
      path: shared,
      status: "ready",
      reused: false,
    };
    await writeManifest(shared, outcome).catch(() => {});
    sysLog(`Prepared environment saved at ${shared}`);
    return outcome;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    sysLog(`Could not keep the prepared environment: ${message}`);
    return {
      key,
      keyHash,
      path: shared,
      status: "failed",
      reused: false,
      errorMessage: message,
    };
  }
}

async function runInstall(
  wtPath: string,
  plan: InstallPlan,
  cacheRoot: string | null,
  sysLog: (msg: string) => void
): Promise<{ ok: boolean; exitCode: number }> {
  const command = cacheRoot ? withCache(plan.command, cacheRoot) : plan.command;
  sysLog(`Running automatic dependency installation: ${command.join(" ")}...`);
  try {
    const proc = Bun.spawn(command, {
      cwd: wtPath,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...agentProcessEnv(),
        NODE_ENV: "development",
      },
    });

    const stdoutText = await new Response(proc.stdout).text();
    const stderrText = await new Response(proc.stderr).text();
    const exitCode = await proc.exited;

    if (stdoutText.trim()) sysLog(stdoutText.trim());
    if (stderrText.trim()) sysLog(stderrText.trim());

    if (exitCode !== 0) {
      sysLog(`Dependency installation failed with exit code ${exitCode}`);
      return { ok: false, exitCode };
    }
    sysLog("Dependencies installed successfully.");
    return { ok: true, exitCode };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    sysLog(`Error auto-installing dependencies: ${message}`);
    return { ok: false, exitCode: -1 };
  }
}
