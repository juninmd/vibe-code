import { access } from "node:fs/promises";
import { join } from "node:path";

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

export async function detectInstallPlan(wtPath: string): Promise<InstallPlan | null> {
  for (const plan of PLANS) {
    const exists = await access(join(wtPath, plan.lockfile))
      .then(() => true)
      .catch(() => false);
    if (exists) return plan;
  }
  return null;
}
