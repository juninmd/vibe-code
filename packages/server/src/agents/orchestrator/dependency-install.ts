import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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

/** Directory that keeps one prepared `node_modules` per lockfile content. */
export async function sharedEnvDir(
  barePath: string,
  wtPath: string,
  plan: InstallPlan
): Promise<string> {
  const lockfile = await readFile(join(wtPath, plan.lockfile));
  const hash = createHash("sha256").update(lockfile).digest("hex").slice(0, 16);
  return join(resolve(barePath), "vibe-deps", `${plan.lockfile}-${hash}`);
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

/** True when a complete environment for this lockfile is already on the PVC. */
async function reuseEnv(wtPath: string, envDir: string): Promise<boolean> {
  if (!(await exists(join(envDir, ".ready"))) || !(await exists(join(envDir, "node_modules")))) {
    return false;
  }
  await linkNodeModules(wtPath, envDir);
  return true;
}

/**
 * Moves the fresh `node_modules` into the PVC and links it back. A concurrent
 * run may win the same lockfile: use its environment instead of failing.
 */
async function persistEnv(wtPath: string, envDir: string): Promise<boolean> {
  await mkdir(envDir, { recursive: true });
  if (!(await exists(join(envDir, ".ready")))) {
    await rm(join(envDir, "node_modules"), { recursive: true, force: true });
  }

  let ownsTree = false;
  try {
    await rename(join(wtPath, "node_modules"), join(envDir, "node_modules"));
    ownsTree = true;
    await writeFile(join(envDir, ".ready"), "", "utf8");
  } catch {
    if (!(await exists(join(envDir, ".ready")))) return false;
  }

  try {
    await linkNodeModules(wtPath, envDir);
    return true;
  } catch {
    // A platform without directory links: keep this run's tree and leave the
    // shared environment for a platform that can use it.
    if (ownsTree) {
      await rename(join(envDir, "node_modules"), join(wtPath, "node_modules")).catch(() => {});
      await rm(join(envDir, ".ready"), { force: true }).catch(() => {});
    }
    return false;
  }
}

export interface InstallOptions {
  /** Bare repository on the PVC; enables the shared environment and download cache. */
  barePath?: string;
}

/**
 * Installs the repository dependencies before the agent starts. With a bare
 * repository on the PVC, the prepared `node_modules` is kept under it and
 * reused by the next worktree whose lockfile has the same content; the package
 * manager cache also lives there, so a cold worktree never re-downloads.
 */
export async function installDependencies(
  wtPath: string,
  sysLog: (msg: string) => void,
  options: InstallOptions = {}
): Promise<void> {
  if (!(await exists(join(wtPath, "package.json")))) return;

  const plan = await detectInstallPlan(wtPath);
  if (!plan) {
    sysLog("No lockfile found; skipping automatic dependency installation.");
    return;
  }

  const barePath = options.barePath && (await exists(options.barePath)) ? options.barePath : null;
  let shared: string | null = null;
  if (barePath) {
    try {
      if (!(await isWorkspaceRepo(wtPath))) shared = await sharedEnvDir(barePath, wtPath, plan);
    } catch {
      shared = null;
    }
    if (shared) {
      try {
        if (await reuseEnv(wtPath, shared)) {
          sysLog(`Reusing prepared dependencies from ${shared}`);
          return;
        }
      } catch {
        // Fall through to a normal install.
      }
    }
  }

  const cacheRoot = barePath ? join(resolve(barePath), "vibe-deps", "cache") : null;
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
      return;
    }
    sysLog("Dependencies installed successfully.");

    if (shared) {
      try {
        if (await persistEnv(wtPath, shared)) {
          sysLog(`Prepared environment saved at ${shared}`);
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        sysLog(`Could not keep the prepared environment: ${message}`);
      }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    sysLog(`Error auto-installing dependencies: ${message}`);
  }
}
