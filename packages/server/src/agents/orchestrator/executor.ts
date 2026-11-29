import { access, appendFile, mkdir, readFile, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  AgentRun,
  RunPhase,
  RunStateSnapshot,
  SkillPayload,
  Task,
  TaskArtifactKind,
} from "@vibe-code/shared";
import { permissionModeOf, REMOTE_SESSION_TAG } from "@vibe-code/shared";
import type { Db } from "../../db";
import type { GitService } from "../../git/git-service";
import { agentGitHubEnv, resolveGitHubToken } from "../../git/github-credentials";
import { resolveMcpServers } from "../../mcp/default-servers";
import { createTelegramNotifier } from "../../notifications/telegram";
import { sanitizeRunForExternal } from "../../security/access-control";
import { readAccountCredential } from "../../security/account-credentials";
import { consumeGrant, findActiveGrant, grantPr, type PrGrantRow } from "../../security/pr-grants";
import type { SkillsLoader } from "../../skills/loader";
import { agentProcessEnv } from "../../utils/agent-env";
import type { BroadcastHub } from "../../ws/broadcast";
import type { AgentEngine } from "../engine";
import { deleteVirtualKey, generateVirtualKey, getLiteLLMBaseUrl } from "../litellm-client";
import { MemoryService } from "../memory-service";
import { runBaselineCheck } from "./baseline-check";
import { captureCheckpoint } from "./checkpoints";
import { runPostRunEvaluator } from "./evaluator";
import { handleAgentEvent } from "./event-handler";
import { captureFrontendScreenshotIfNeeded } from "./frontend-shot";
import { handoffPreamble, handoffTranscript } from "./handoff";
import { writeHarnessContext } from "./harness-context";
import { runPlannerIfNeeded } from "./planner";
import { prEvidenceSection } from "./pr-evidence";
import { appendRuntimeContextHints, buildContextAsync } from "./prompt";
import { REVIEW_ENABLED, REVIEW_STRICT, runReviewPipeline } from "./review";
import { SESSION_TOOLING_RULES } from "./session-rules";
import { logAgentFinish, logAgentStart, logOrchestratorEvent } from "./terminal-logger";
import { computeRunQualityScore, verifyWorktree, type WorktreeVerificationResult } from "./verify";

const REVIEW_AUTO_APPLY = process.env.VIBE_CODE_REVIEW_AUTO_APPLY !== "false";
const DOCS_AUTO_APPLY = process.env.VIBE_CODE_DOCS_AUTO_APPLY !== "false";
const FINAL_VALIDATOR_MAX_ATTEMPTS =
  Number(process.env.VIBE_CODE_FINAL_VALIDATOR_MAX_ATTEMPTS) > 0
    ? Number(process.env.VIBE_CODE_FINAL_VALIDATOR_MAX_ATTEMPTS)
    : 3;

export function taskSlug(task: Task): string {
  return task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48);
}

export function docsRelativePath(task: Task): string {
  const slug = taskSlug(task);
  return `docs/tasks/${slug || "task"}.md`;
}

export function normalizeAsciiText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E\n\r\t]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function buildReviewAutofixPrompt(task: Task, findings: string[]): string {
  const formattedFindings = findings
    .slice(0, 30)
    .map((f, i) => `${i + 1}. ${f}`)
    .join("\n");
  return [
    "You are continuing an existing coding task after review feedback.",
    "Apply the actionable review suggestions below directly in the repository.",
    "",
    "Rules:",
    "- Do NOT use `pgrep`; use `ps|grep` alternatives when needed.",
    "- If a tool call is denied by policy, switch approach and continue (do not retry the same denied tool).",
    "- Implement concrete fixes in code and tests when relevant.",
    "- If changed logic has no tests, add automated tests.",
    "- If the task creates a new frontend project, use React + Vite (prefer TypeScript) instead of plain HTML/JS.",
    "- Do NOT rewrite unrelated files.",
    "- Keep fixes minimal and aligned with the existing stack.",
    "- If a suggestion is not applicable, skip it and continue with the rest.",
    "- Do not open PRs or perform git push; only change files.",
    "",
    "Task context:",
    `Title: ${task.title}`,
    task.description ? `Description: ${task.description}` : "",
    "",
    "Actionable review findings:",
    formattedFindings,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildDocsAutofixPrompt(task: Task, findings: string[]): string {
  const docsFile = docsRelativePath(task);
  const screenshotFile = `docs/assets/${taskSlug(task) || "task"}.png`;
  const formattedFindings = findings
    .slice(0, 30)
    .map((f, i) => `${i + 1}. ${f}`)
    .join("\n");
  return [
    "You are the documentation finisher for this task.",
    "Implement documentation updates directly in the repository.",
    "",
    "Required actions:",
    `1) Create or update ${docsFile} with detailed content.`,
    "2) Include clear sections: Contexto, Funcionalidades entregues, Decisões de arquitetura, Impactos e riscos, Como validar, Rollback, Próximos passos.",
    "3) If behavior/contracts/workflow changed, update README.md and/or AGENTS.md accordingly.",
    "4) Ensure docs explicitly mention testing strategy and commands used.",
    "5) For frontend tasks ONLY: if the app is already running and you can discover its URL, try to capture the UI. This is OPTIONAL — skip silently if the app is not running or the tool is unavailable.",
    "6) Do NOT start or build the app just to take a screenshot. Do NOT capture the Vibe-Code dashboard unless the task explicitly modifies the Vibe-Code UI itself.",
    `7) If a screenshot was taken, save it to ${screenshotFile} and reference it in docs with a relative markdown image link. Otherwise omit any image reference.`,
    "8) Add an 'Evidencias visuais' section in docs: include the target app URL if found, and either the screenshot path or a one-line note explaining why capture was skipped.",
    "9) If frontend was created from scratch, document why React + Vite was used and project structure.",
    "10) Keep text factual and based only on current repository changes.",
    "11) Do not push or open PR; only modify files.",
    "12) Environment policy: avoid `run_shell_command` and `pgrep`; if denied by policy, use allowed alternatives and proceed.",
    "",
    "Task context:",
    `Title: ${task.title}`,
    task.description ? `Description: ${task.description}` : "",
    "",
    "Documentation review findings:",
    formattedFindings ||
      "(no explicit findings; still create detailed docs file based on current diff)",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildValidationRepairPrompt(
  task: Task,
  verification: WorktreeVerificationResult,
  memoryContext?: string
): string {
  const failedResult = verification.results.find((result) => !result.passed);
  const failedOutput = [failedResult?.stdout, failedResult?.stderr]
    .filter(Boolean)
    .join("\n")
    .trim()
    .slice(-6000);

  return [
    "You are continuing an autonomous coding task after deterministic validation failed.",
    "Fix the repository so the deterministic quality gate passes on the next attempt.",
    "",
    "Rules:",
    "- Do NOT ask for validation commands; the harness already ran them deterministically.",
    "- Fix only the reported failures and any directly related defects.",
    "- Add or adjust tests when behavior changes.",
    "- Do not push and do not open PR/MR; only modify repository files.",
    "",
    "Deterministic validation summary:",
    verification.summary,
    failedResult ? `Failed command: ${failedResult.command}` : "",
    failedOutput ? `Failure output:\n${failedOutput}` : "",
    memoryContext ? `\n\n## Previous Attempts Context\n${memoryContext}` : "",
    "",
    "Task context:",
    `Title: ${task.title}`,
    task.description ? `Description: ${task.description}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Adds `entry` to the repo's info/exclude, so it stays out of status, diffs and commits. */
export async function ensureGitignoreEntry(wtPath: string, entry: string): Promise<void> {
  // info/exclude instead of .gitignore avoids tracked changes. In a worktree `.git`
  // is a file, so ask git where the (shared) exclude file lives.
  try {
    const proc = Bun.spawn(
      ["git", "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"],
      {
        cwd: wtPath,
        stdout: "pipe",
        stderr: "ignore",
      }
    );
    const gitignorePath = (await new Response(proc.stdout).text()).trim();
    if ((await proc.exited) !== 0 || !gitignorePath) return;
    await mkdir(dirname(gitignorePath), { recursive: true });
    const content = await readFile(gitignorePath, "utf8").catch(() => "");
    const lines = content.split("\n").map((l) => l.trim());
    if (!lines.includes(entry)) {
      await appendFile(gitignorePath, `\n${entry}\n`, "utf8");
    }
  } catch {
    // Best effort — don't block execution if .gitignore write fails
  }
}

/** Extract persona name from a review finding line like "[Frontend Review] WARNING: ..." */
export function extractPersona(finding: string): string {
  const match = finding.match(/^\[([^\]]+)\]/);
  if (match) return match[1].toLowerCase().replace(/\s+review$/i, "");
  return "unknown";
}

export function normalizeRepoWebUrl(repoUrl: string): string {
  const sshMatch = repoUrl.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2].replace(/\.git$/, "")}`;
  }

  try {
    const u = new URL(repoUrl);
    u.pathname = u.pathname.replace(/\.git$/, "").replace(/\/$/, "");
    return `${u.origin}${u.pathname}`;
  } catch {
    return repoUrl.replace(/\.git$/, "").replace(/\/$/, "");
  }
}

export function extractDocsAssetPath(rawPath: string): string | null {
  const withoutQuery = rawPath.split(/[?#]/)[0].trim();
  const normalized = withoutQuery.replace(/^\.?\//, "");
  if (normalized.startsWith("docs/assets/")) return normalized;

  const idx = normalized.indexOf("docs/assets/");
  if (idx >= 0) return normalized.slice(idx);

  return null;
}

export function buildAssetBlobUrl(repoUrl: string, branch: string, assetPath: string): string {
  const base = normalizeRepoWebUrl(repoUrl);
  const encodedBranch = encodeURIComponent(branch).replace(/%2F/g, "/");
  const encodedAssetPath = assetPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  if (base.includes("github.com")) {
    return `${base}/blob/${encodedBranch}/${encodedAssetPath}`;
  }

  if (base.includes("gitlab")) {
    return `${base}/-/blob/${encodedBranch}/${encodedAssetPath}?ref_type=heads`;
  }

  return `${base}/-/blob/${encodedBranch}/${encodedAssetPath}`;
}

function recordTaskArtifact(
  db: Db,
  task: Task,
  run: AgentRun,
  artifact: {
    kind: TaskArtifactKind;
    title: string;
    uri: string;
    metadata?: Record<string, unknown>;
  }
): void {
  try {
    db.artifacts.upsert({
      taskId: task.id,
      runId: run.id,
      kind: artifact.kind,
      title: artifact.title,
      uri: artifact.uri,
      metadata: artifact.metadata ?? null,
    });
  } catch {
    // Operational metadata should never fail an agent run.
  }
}

export function rewriteDocsAssetLinks(body: string, repoUrl: string, branch: string): string {
  return body.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, alt, target) => {
    const assetPath = extractDocsAssetPath(target);
    if (!assetPath) return full;
    const blobUrl = buildAssetBlobUrl(repoUrl, branch, assetPath);
    return `![${alt}](${blobUrl})`;
  });
}

/** Builds PR body using only the docs generated in the docs step. */
async function buildPRBody(
  task: Task,
  wtPath: string,
  repoUrl: string,
  branch: string
): Promise<string> {
  const docsRel = docsRelativePath(task);
  const docsFile = join(wtPath, docsRel);

  // Use only docs-generated content for MR description.
  try {
    const docsText = (await readFile(docsFile, "utf8")).trim();
    if (docsText) {
      const clipped =
        docsText.length > 12000 ? `${docsText.slice(0, 12000)}\n\n...[truncated]` : docsText;
      return normalizeAsciiText(rewriteDocsAssetLinks(clipped, repoUrl, branch));
    }
  } catch {
    // Optional docs file
  }

  // Fallback when docs file is missing or empty.
  return normalizeAsciiText(task.description?.trim() || `Task: ${task.title}`);
}

export async function autoInstallDependencies(
  wtPath: string,
  sysLog: (msg: string) => void
): Promise<void> {
  const hasPackageJson = await access(join(wtPath, "package.json"))
    .then(() => true)
    .catch(() => false);
  if (!hasPackageJson) return;

  sysLog("Detecting package manager for dependency installation...");
  let installCmd: string[] = [];

  const hasBunLock = await access(join(wtPath, "bun.lock"))
    .then(() => true)
    .catch(() => false);
  const hasPnpmLock = await access(join(wtPath, "pnpm-lock.yaml"))
    .then(() => true)
    .catch(() => false);
  const hasNpmLock = await access(join(wtPath, "package-lock.json"))
    .then(() => true)
    .catch(() => false);

  if (hasBunLock) {
    installCmd = ["bun", "install"];
  } else if (hasPnpmLock) {
    installCmd = ["pnpm", "install"];
  } else if (hasNpmLock) {
    installCmd = ["npm", "install"];
  } else {
    installCmd = ["bun", "install"]; // Default fallback
  }

  sysLog(`Running automatic dependency installation: ${installCmd.join(" ")}...`);
  try {
    const proc = Bun.spawn(installCmd, {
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

    if (exitCode === 0) {
      sysLog("Dependencies installed successfully.");
    } else {
      sysLog(`Dependency installation failed with exit code ${exitCode}`);
    }
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    sysLog(`Error auto-installing dependencies: ${errMsg}`);
  }
}

export async function runWorkspaceScripts(
  type: "setup" | "teardown",
  wtPath: string,
  repoName: string,
  sysLog: (msg: string) => void
): Promise<void> {
  let configPath = join(wtPath, ".superset", "config.json");
  let configExists = false;

  try {
    await access(configPath);
    configExists = true;
  } catch {
    configPath = join(wtPath, ".vibe-code", "config.json");
    try {
      await access(configPath);
      configExists = true;
    } catch {
      return; // No config found
    }
  }

  if (!configExists) return;

  try {
    const configContent = await readFile(configPath, "utf8");
    const config = JSON.parse(configContent);
    const scripts = config[type];

    if (Array.isArray(scripts) && scripts.length > 0) {
      sysLog(`Running ${type} scripts from ${configPath}...`);
      const env = {
        ...agentProcessEnv(),
        SUPERSET_WORKSPACE_NAME: repoName,
        SUPERSET_ROOT_PATH: wtPath,
        VIBE_CODE_WORKSPACE_NAME: repoName,
        VIBE_CODE_ROOT_PATH: wtPath,
      };

      for (const script of scripts) {
        if (typeof script !== "string") continue;
        sysLog(`> ${script}`);

        const proc = Bun.spawn(["sh", "-c", script], {
          cwd: wtPath,
          env,
          stdout: "pipe",
          stderr: "pipe",
        });

        const stdoutText = await new Response(proc.stdout).text();
        const stderrText = await new Response(proc.stderr).text();
        const exitCode = await proc.exited;

        if (stdoutText.trim()) sysLog(stdoutText.trim());
        if (stderrText.trim()) sysLog(stderrText.trim());

        if (exitCode !== 0) {
          sysLog(`${type} script '${script}' failed with exit code ${exitCode}`);
        }
      }
      sysLog(`${type} scripts completed.`);
    }
  } catch (err: any) {
    sysLog(`Failed to execute ${type} scripts: ${err.message}`);
  }
}

export function escalateModel(currentModel?: string): string | undefined {
  if (!currentModel) return undefined;
  const lower = currentModel.toLowerCase();
  if (lower.includes("flash")) {
    if (lower.includes("gemini")) {
      return "gemini-2.5-pro";
    }
    return "gpt-4o";
  }
  if (lower.includes("mini") || lower.includes("gpt-3.5") || lower.includes("gpt-4o-mini")) {
    return "gpt-4o";
  }
  if (lower.includes("gpt-4o") || lower.includes("pro") || lower.includes("gpt-4")) {
    return "claude-3-5-sonnet-20241022";
  }
  return currentModel;
}

/** The opening request plus the logs of the session's earlier turns (last 20 kept runs), oldest first. */
function conversationLogs(db: Db, task: Task, currentRunId: string) {
  const earlier = db.runs
    .listByTask(task.id)
    .filter((r) => r.id !== currentRunId && !r.rewoundAt)
    .slice(0, 20)
    .reverse()
    .flatMap((r) => db.logs.listByRun(r.id));
  return [{ stream: "stdin", content: task.description }, ...earlier];
}

export async function executeAgent(
  task: Task,
  run: AgentRun,
  engine: AgentEngine,
  repo: any,
  abort: AbortController,
  db: Db,
  git: GitService,
  hub: BroadcastHub,
  sysLog: (content: string) => void,
  onFinish: () => void,
  model?: string,
  skillsLoader?: SkillsLoader,
  orchestrator?: import("../orchestrator").Orchestrator,
  registry?: import("../registry").EngineRegistry,
  remoteInput?: string
): Promise<void> {
  const barePath = repo.localPath ?? (await git.getBarePath(repo.name, repo.url));
  const slugTitle = task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40);
  let branch = `vibe-code/${run.id.slice(0, 8)}/${slugTitle}`;
  let resumeExistingBranch = false;
  const isRemoteSession = task.tags?.includes(REMOTE_SESSION_TAG) ?? false;

  const TIMEOUT_MS = Number(process.env.VIBE_CODE_AGENT_TIMEOUT_MS) || 2 * 60 * 60 * 1000;
  const INACTIVITY_MS = Number(process.env.VIBE_CODE_INACTIVITY_MS) || 10 * 60 * 1000;
  let timedOut = false;
  let stalledDueToInactivity = false;
  let lastActivity = Date.now();

  // Auto-detect a free model when none is explicitly set
  let effectiveModel = model;
  if (!effectiveModel && registry) {
    effectiveModel = (await registry.getDefaultFreeModel(engine.name)) ?? undefined;
  }
  effectiveModel = effectiveModel ?? "auto-free";
  logAgentStart(task.id, engine.name, effectiveModel, repo.name);

  const timeoutId = setTimeout(() => {
    timedOut = true;
    logOrchestratorEvent(
      `Task ${task.id.slice(0, 8)} timed out after ${TIMEOUT_MS / 60000}m`,
      "warn"
    );
    db.runs.updateStateSnapshot(run.id, "timed_out");
    abort.abort();
  }, TIMEOUT_MS);

  const monitorId = setInterval(() => {
    // Waiting on the operator is not a stall.
    if (orchestrator?.approvals.hasPending(run.id) || orchestrator?.questions.hasPending(run.id))
      lastActivity = Date.now();
    const inactiveSecs = Math.round((Date.now() - lastActivity) / 1000);
    if (Date.now() - lastActivity > INACTIVITY_MS) {
      timedOut = true;
      stalledDueToInactivity = true;
      logOrchestratorEvent(
        `Task ${task.id.slice(0, 8)} stalled — no activity for ${inactiveSecs}s`,
        "warn"
      );
      db.runs.updateStateSnapshot(run.id, "stalled");
      abort.abort();
    }
  }, 30_000);

  let wtPath: string | undefined;
  let litellmTokenId: string | undefined;
  let skillPayload: SkillPayload | undefined;
  let validatorAttempts = 0;
  let createdContextFiles: string[] = [];
  let reviewBlockerCount = 0;
  let reviewWarningCount = 0;
  let prCreated = false;
  let runStartTime = Date.now();
  let capturedCostStats: object | null = null;
  let costWarningSent = false;
  const accumulatedTokenUsage: Record<
    string,
    {
      total_tokens: number;
      input_tokens: number;
      output_tokens: number;
      input_cost?: number;
      output_cost?: number;
      total_cost?: number;
    }
  > = {};
  let resumeSessionId: string | undefined;
  let handoffFrom: string | undefined;
  let restartAfterRewind = false;
  let activeSessionId: string | undefined;
  let validationRecordCount = 0;
  let latestVerification: WorktreeVerificationResult | null = null;
  const memoryService = new MemoryService(db);
  const isConflictResolutionTask = task.tags?.includes("conflict-resolution") ?? false;

  const setRunPhase = (
    phase: RunPhase,
    extra: Partial<RunStateSnapshot> = {},
    broadcast = true
  ) => {
    db.runs.updateStateSnapshot(run.id, phase, {
      branch,
      worktreePath: wtPath ?? null,
      sessionId: activeSessionId ?? null,
      validatorAttempts,
      ...extra,
    });
    if (broadcast) {
      const ts = new Date().toISOString();
      hub.broadcastToTask(task.id, {
        type: "phase_changed",
        runId: run.id,
        taskId: task.id,
        phase,
        timestamp: ts,
      });
      hub.broadcastToTask(task.id, {
        type: "execution_event",
        taskId: task.id,
        runId: run.id,
        event: {
          id: `${Date.now()}-${phase}`,
          runId: run.id,
          taskId: task.id,
          type: "phase",
          phase,
          timestamp: ts,
        },
      });
    }
    logOrchestratorEvent(
      `harness_phase_started task=${task.id.slice(0, 8)} phase=${phase} engine=${engine.name}`,
      "info"
    );
  };

  const recordValidationArtifact = (
    title: string,
    verification: WorktreeVerificationResult,
    metadata: Record<string, unknown> = {}
  ) => {
    validationRecordCount += 1;
    recordTaskArtifact(db, task, run, {
      kind: "other",
      title,
      uri: `run:${run.id}:validation:${validationRecordCount}`,
      metadata: {
        passed: verification.passed,
        summary: verification.summary,
        commands: verification.commands,
        results: verification.results.map((result) => ({
          name: result.name,
          command: result.command,
          exitCode: result.exitCode,
          passed: result.passed,
          stdoutTail: result.stdout.slice(-2000),
          stderrTail: result.stderr.slice(-2000),
        })),
        ...metadata,
      },
    });
  };

  const runDeterministicVerification = async (
    title: string,
    metadata: Record<string, unknown> = {}
  ): Promise<WorktreeVerificationResult> => {
    if (!wtPath) {
      throw new Error("Missing worktree path for deterministic verification");
    }

    const verification = await verifyWorktree(wtPath, sysLog);
    setRunPhase(
      "validating",
      {
        validationCommands: [...verification.commands],
        validationSummary: verification.summary,
      },
      false
    );
    recordValidationArtifact(title, verification, metadata);
    if (verification.passed) {
      try {
        await captureFrontendScreenshotIfNeeded(wtPath, task, run, db, sysLog);
      } catch (err: any) {
        sysLog(`[verify] Failed to capture frontend screenshot: ${err.message}`);
      }
    } else {
      const failed = verification.results.find((result) => !result.passed);
      logOrchestratorEvent(
        `validation_failed command='${failed?.command ?? "unknown"}' exit_code=${failed?.exitCode ?? -1} artifact=run:${run.id}:validation:${validationRecordCount}`,
        "error"
      );
    }
    return verification;
  };

  try {
    let reusableWorkspacePath: string | null = null;

    if (
      (isRemoteSession || task.status === "failed" || isConflictResolutionTask) &&
      task.branchName
    ) {
      await git.fetchRepo(barePath);
      const exists = await git.branchExists(barePath, task.branchName);
      if (exists) {
        branch = task.branchName;
        resumeExistingBranch = true;

        const previousRun =
          isRemoteSession || task.status === "failed"
            ? db.runs
                .listByTask(task.id)
                .find(
                  (r) =>
                    r.id !== run.id &&
                    (isRemoteSession || r.status === "failed") &&
                    !!r.worktreePath
                )
            : null;

        // Another engine cannot resume this CLI session, and a rewound one remembers the
        // discarded turns: both start fresh with the transcript.
        if (isRemoteSession && previousRun && previousRun.engine !== engine.name) {
          handoffFrom = previousRun.engine;
          sysLog(
            `[handoff] ${previousRun.engine} → ${engine.name}: new session with the conversation so far`
          );
        } else if (isRemoteSession && previousRun?.rewoundAt) {
          restartAfterRewind = true;
          sysLog("[rewind] new session from the rewound point of the conversation");
        } else {
          resumeSessionId = previousRun?.sessionId ?? undefined;
        }
        activeSessionId = resumeSessionId;
        if (activeSessionId) db.runs.updateSessionId(run.id, activeSessionId);

        if (previousRun?.worktreePath) {
          try {
            await access(previousRun.worktreePath);
            reusableWorkspacePath = previousRun.worktreePath;
          } catch {
            if (isRemoteSession)
              throw new Error("The remote session workspace is no longer available");
            reusableWorkspacePath = null;
          }
        }
      } else if (isRemoteSession) {
        throw new Error("The remote session branch is no longer available");
      }
    }

    db.runs.updateStatus(run.id, "running", { started_at: new Date().toISOString() });
    setRunPhase("setup", {
      resumeFromRunId: resumeSessionId ? "previous-failed-run" : null,
    });
    sysLog("Setting up workspace...");

    if (reusableWorkspacePath) {
      wtPath = reusableWorkspacePath;
      await git.fetchRepo(barePath);
      sysLog(`Workspace reused at ${wtPath}`);
      recordTaskArtifact(db, task, run, {
        kind: "worktree",
        title: "Reused workspace",
        uri: wtPath,
        metadata: { branch, reused: true },
      });
    } else {
      wtPath = await git.createWorktree(
        barePath,
        branch,
        repo.name,
        run.id,
        task.baseBranch || repo.defaultBranch,
        !resumeExistingBranch
      );
      sysLog(`Workspace ready at ${wtPath}`);
      // Sync with base branch before agent starts to avoid future conflicts.
      // Conflict-resolution tasks intentionally keep the rebase conflict state
      // so the agent can inspect and resolve the real files instead of seeing a clean tree.
      const syncResult = await git.syncWithBase(wtPath, task.baseBranch || repo.defaultBranch, {
        preserveConflict: isConflictResolutionTask,
      });
      if (syncResult.ok) {
        sysLog(`Branch synced with origin/${task.baseBranch || repo.defaultBranch}`);
      } else if (isConflictResolutionTask) {
        sysLog(
          `Merge conflict prepared against origin/${task.baseBranch || repo.defaultBranch}; workspace kept in rebase state for the agent to resolve.`
        );
      } else {
        sysLog(`Branch sync skipped (new branch or no divergence): ${syncResult.message}`);
      }
      recordTaskArtifact(db, task, run, {
        kind: "worktree",
        title: "Execution workspace",
        uri: wtPath,
        metadata: { branch, reused: false },
      });
    }

    db.runs.updateStatus(run.id, "running", { worktree_path: wtPath });
    if (isRemoteSession) db.tasks.updateField(task.id, "branch_name", branch);
    setRunPhase("worktree_ready");

    if (!reusableWorkspacePath) {
      // Auto-install dependencies if package.json exists
      await autoInstallDependencies(wtPath, sysLog);

      // Run setup scripts if available
      await runWorkspaceScripts("setup", wtPath, repo.name, sysLog);

      // M4: Baseline verification — detect pre-existing breakage before autonomous runs.
      // Skip on interactive remote sessions so the first turn starts immediately.
      if (!isRemoteSession) {
        const baseline = await runBaselineCheck(wtPath);
        if (baseline.skipped) {
          sysLog(`Baseline check: ${baseline.details}`);
        } else if (baseline.passed) {
          sysLog("Baseline check: passed ✓");
        } else {
          sysLog("Baseline check: FAILED — pre-existing issues detected (agent will be informed)");
          sysLog(baseline.details);
        }
      }

      // Ensure opencode.json won't pollute git history
    }
    await ensureGitignoreEntry(wtPath, "opencode.json");
    // Harness context and Playwright evidence never show up as changes.
    await ensureGitignoreEntry(wtPath, ".vibe-code/");

    // Generate a per-run virtual key in LiteLLM when enabled.
    // When disabled, engines use native API keys from the environment.
    const litellmEnabled = db.settings.get("litellm_enabled") !== "false";
    let litellmKey: string | undefined;
    let litellmBaseUrl: string | undefined;

    if (litellmEnabled) {
      try {
        const baseUrl = getLiteLLMBaseUrl(db.settings.get("litellm_base_url"));
        const vk = await generateVirtualKey(task.id, engine.name, baseUrl);
        litellmKey = vk.key;
        litellmBaseUrl = baseUrl;
        litellmTokenId = vk.tokenId;
        db.runs.updateLitellmTokenId(run.id, vk.tokenId);
        sysLog("LiteLLM proxy: enabled (virtual key generated)");
      } catch (err: any) {
        sysLog(`LiteLLM proxy: unavailable (${err.message}). Using native API keys.`);
      }
    } else {
      sysLog("LiteLLM proxy: disabled by setting. Using native API keys.");
    }

    // Native API keys stored via settings UI (used when LiteLLM is disabled).
    const nativeApiKeys = {
      gemini: db.settings.get("gemini_api_key") || undefined,
      anthropic: db.settings.get("anthropic_api_key") || undefined,
      openai: db.settings.get("openai_api_key") || undefined,
    };

    // Per-account OpenCode Go key: the workspace owner's encrypted credential
    // wins over the server-wide setting (issue #262). An unreadable credential
    // blocks the run with a redacted reason instead of silently using another
    // account's key.
    let accountOpenCodeKey: string | undefined;
    if (repo.workspaceId) {
      const owner = db.raw
        .query<{ owner_account_id: string | null }, [string]>(
          "SELECT owner_account_id FROM workspaces WHERE id = ?"
        )
        .get(repo.workspaceId)?.owner_account_id;
      if (owner) {
        try {
          accountOpenCodeKey = readAccountCredential(db, owner, "opencode_go") ?? undefined;
        } catch (err) {
          const message = err instanceof Error ? err.message : "credential unavailable";
          throw new Error(`OpenCode credential for this account is unusable: ${message}`);
        }
      }
    }

    // User MCP servers plus the defaults (GitHub, GitLab, Playwright, Context7).
    const mcpServers = await resolveMcpServers(db.settings, { workspace: wtPath });

    if (resumeExistingBranch) {
      sysLog(`Branch: ${branch} (resuming from previous failed run)`);
      sysLog(
        reusableWorkspacePath
          ? "Resume mode: continuing from preserved workspace + branch state."
          : "Resume mode: continuing from latest committed state on the same branch."
      );
      if (resumeSessionId) {
        sysLog(`Resume mode: resuming ${engine.name} session ${resumeSessionId}`);
      }
    } else {
      sysLog(`Branch: ${branch}`);
    }

    let agentExitCode: number | null = null;
    runStartTime = Date.now();

    // M1.3: Build structured context with SkillPayload
    const findingsLoader = (repoId: string) =>
      db.findings.getRecentByRepo(repoId).map((f) => ({
        persona: f.persona,
        severity: f.severity,
        content: f.content,
      }));

    const parentTaskLoader = async (parentId: string) => {
      const p = db.tasks.getById(parentId);
      if (!p) return null;
      return {
        id: p.id,
        title: p.title,
        description: p.description,
        parentId: p.parentTaskId,
      };
    };

    const contextResult = await buildContextAsync(
      task,
      wtPath,
      skillsLoader,
      task.repoId,
      findingsLoader,
      parentTaskLoader,
      (currentTask) => memoryService.getRelevantContext(currentTask),
      () => db.metrics.skillEffectiveness()
    );
    const prompt = contextResult.prompt;
    skillPayload = contextResult.skills;
    logOrchestratorEvent(
      `context_bundle_built skills=${skillPayload.skills.length + skillPayload.rules.length} memories=${contextResult.memoryEntries} workflow=${skillPayload.workflow?.name ?? "none"}`
    );
    recordTaskArtifact(db, task, run, {
      kind: "governance",
      title: "Context bundle",
      uri: `run:${run.id}:context-bundle`,
      metadata: {
        contractLayers: contextResult.contractBundle.layers,
        selection: contextResult.selectionMetadata,
      },
    });

    // M7.2: Record loaded skills only after the CLI has actually started emitting events.
    const loadedSkillNames = [
      ...skillPayload.rules.map((r) => `rule:${r.name}`),
      ...skillPayload.skills.map((s) => `skill:${s.name}`),
      ...skillPayload.agents.map((a) => `agent:${a.name}`),
      ...(skillPayload.workflow ? [`workflow:${skillPayload.workflow.name}`] : []),
    ];
    let cliSkillsRecorded = false;
    const recordCliLoadedSkills = () => {
      if (cliSkillsRecorded) return;
      cliSkillsRecorded = true;
      db.runs.updateMatchedSkills(run.id, loadedSkillNames);
    };

    // M3.6: Prepare engine-native context files (GEMINI.md, .claude/instructions.md, etc.)
    if (engine.prepareWorkdir) {
      try {
        createdContextFiles = await engine.prepareWorkdir(wtPath, skillPayload);
        for (const f of createdContextFiles) {
          const relative = f.startsWith(wtPath) ? f.slice(wtPath.length + 1) : f;
          await ensureGitignoreEntry(wtPath, relative);
        }
        if (createdContextFiles.length > 0) {
          sysLog(`Engine-native context: ${createdContextFiles.length} file(s) written`);
        }
      } catch (err: any) {
        sysLog(`Engine-native context: failed (${err.message}), continuing with prompt only`);
      }
    }

    // M2: Write harness context files (.vibe-code/context/PROGRESS.md + TASK.json)
    try {
      const harnessFiles = await writeHarnessContext(task, run, wtPath, db, git);
      for (const f of harnessFiles) {
        createdContextFiles.push(f);
        const relative = f.startsWith(wtPath) ? f.slice(wtPath.length + 1) : f;
        await ensureGitignoreEntry(wtPath, relative);
      }
      sysLog("Harness context written (.vibe-code/context/)");
    } catch (err: any) {
      sysLog(`Harness context write failed (${err.message}), continuing`);
    }

    // M5: Planner micro-step — expand short descriptions into a full spec
    let plannerSpec: string | null = null;
    if (!isRemoteSession && litellmBaseUrl && litellmKey) {
      try {
        const plannerResult = await runPlannerIfNeeded(
          task.title,
          task.description ?? "",
          wtPath,
          litellmBaseUrl,
          litellmKey
        );
        if (plannerResult) {
          plannerSpec = plannerResult.spec;
          createdContextFiles.push(plannerResult.specPath);
          const relative = plannerResult.specPath.startsWith(wtPath)
            ? plannerResult.specPath.slice(wtPath.length + 1)
            : plannerResult.specPath;
          await ensureGitignoreEntry(wtPath, relative);
          db.tasks.updatePlannerSpec(task.id, plannerSpec);
          sysLog("Planner: spec expanded and written to .vibe-code/context/SPEC.md");
        }
      } catch (err: any) {
        sysLog(`Planner: failed (${err.message}), continuing with original description`);
      }
    }

    // Append context file reference to prompt so agents know where to look
    const promptWithContext = appendRuntimeContextHints(prompt, {
      hasPlannerSpec: Boolean(plannerSpec),
    });

    const scriptsDir = join(process.cwd(), "packages", "server", "scripts");
    const agentEnv: Record<string, string> = {
      VIBE_CODE_WORKSPACE_NAME: repo.name,
      VIBE_CODE_ROOT_PATH: wtPath,
      VIBE_CODE_API_URL: `http://localhost:${process.env.PORT || 3000}`,
      VIBE_CODE_TASK_ID: task.id,
      VIBE_CODE_REPO_ID: task.repoId,
      VIBE_CODE_PARENT_TASK_ID: task.id,
      PATH: `${scriptsDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
      ...agentGitHubEnv(resolveGitHubToken(db)),
    };
    if (task.maxCost !== undefined && task.maxCost !== null) {
      agentEnv.VIBE_CODE_MAX_COST = task.maxCost.toString();
    }
    if (accountOpenCodeKey) agentEnv.OPENCODE_API_KEY = accountOpenCodeKey;

    if (isRemoteSession) {
      try {
        db.runs.setCheckpoint(run.id, await captureCheckpoint(wtPath));
      } catch (error) {
        sysLog(
          `[checkpoint] not recorded, this turn cannot be rewound: ${(error as Error).message}`
        );
      }
    }
    setRunPhase("generating");
    // When resuming a session, the CLI already has the full context stored.
    // Sending the full prompt again would confuse it — just say "continue".
    const remotePrompt = [
      "You are working interactively with the user in a remote coding session.",
      "Work in the current isolated repository. Follow its AGENTS.md and validation instructions.",
      "Respond to the user's message and report changes and validation honestly.",
      "Preserve work for subsequent messages. Do not commit, push, open a PR or deploy unless the user asks.",
      SESSION_TOOLING_RULES,
      ...(handoffFrom || restartAfterRewind
        ? [handoffPreamble(handoffTranscript(conversationLogs(db, task, run.id)), handoffFrom)]
        : []),
      remoteInput ?? task.description,
    ].join("\n\n");
    const effectivePrompt = isRemoteSession
      ? remotePrompt
      : activeSessionId
        ? "continue"
        : promptWithContext;
    if (activeSessionId && !isRemoteSession) {
      sysLog(`[resume] Sending "continue" to session ${activeSessionId} (${engine.name})`);
    }
    for await (const event of engine.execute(effectivePrompt, wtPath, {
      runId: run.id,
      signal: abort.signal,
      model,
      litellmKey,
      litellmBaseUrl,
      nativeApiKeys,
      skills: skillPayload,
      resumeSessionId: activeSessionId,
      env: agentEnv,
      mcpServers,
      skillDirs: skillsLoader?.skillDirs(),
      permissionMode: permissionModeOf(task.tags),
      decidePermission: orchestrator
        ? (ask) => orchestrator.approvals.request(task.id, run.id, ask)
        : undefined,
      // Only a conversation has someone to answer; an autonomous run tells the agent to carry on.
      askQuestion:
        orchestrator && isRemoteSession
          ? (ask) => orchestrator.questions.request(task.id, run.id, ask)
          : undefined,
    })) {
      if (abort.signal.aborted) break;
      recordCliLoadedSkills();
      if (event.type === "session" && event.sessionId) {
        activeSessionId = event.sessionId;
        db.runs.updateSessionId(run.id, activeSessionId);
        setRunPhase("generating", {}, false);
      }
      if (event.type === "complete") {
        agentExitCode = event.exitCode ?? 0;
        continue;
      }
      if (event.type === "cost" && event.costStats) {
        capturedCostStats = event.costStats;
        const activeModelName = model || engine.name;
        if (!accumulatedTokenUsage[activeModelName]) {
          accumulatedTokenUsage[activeModelName] = {
            total_tokens: 0,
            input_tokens: 0,
            output_tokens: 0,
            input_cost: 0,
            output_cost: 0,
            total_cost: 0,
          };
        }
        const currentStats = event.costStats;
        const mUsage = accumulatedTokenUsage[activeModelName];
        mUsage.total_tokens = Math.max(mUsage.total_tokens, currentStats.total_tokens || 0);
        mUsage.input_tokens = Math.max(mUsage.input_tokens, currentStats.input_tokens || 0);
        mUsage.output_tokens = Math.max(mUsage.output_tokens, currentStats.output_tokens || 0);
        if (currentStats.input !== undefined)
          mUsage.input_cost = Math.max(mUsage.input_cost || 0, currentStats.input / 1_000_000);
        if (currentStats.output !== undefined)
          mUsage.output_cost = Math.max(mUsage.output_cost || 0, currentStats.output / 1_000_000);
        mUsage.total_cost = (mUsage.input_cost || 0) + (mUsage.output_cost || 0);
        db.runs.updateTokenUsage(run.id, accumulatedTokenUsage);

        if (task.maxCost !== undefined && task.maxCost !== null && task.maxCost > 0) {
          let currentRunCost = 0;
          for (const key of Object.keys(accumulatedTokenUsage)) {
            currentRunCost += accumulatedTokenUsage[key].total_cost || 0;
          }

          const runs = db.runs.listByTask(task.id);
          let otherRunsCost = 0;
          for (const r of runs) {
            if (r.id !== run.id && r.tokenUsage) {
              for (const modelUsage of Object.values(r.tokenUsage) as any[]) {
                otherRunsCost += modelUsage.total_cost || 0;
              }
            }
          }

          const totalTaskCost = otherRunsCost + currentRunCost;

          if (totalTaskCost >= task.maxCost) {
            sysLog(
              `[BUDGET EXCEEDED] Total task cost ($${totalTaskCost.toFixed(4)}) exceeded maxCost limit ($${task.maxCost.toFixed(4)}). Aborting...`
            );
            abort.abort();
          } else if (totalTaskCost >= task.maxCost * 0.8 && !costWarningSent) {
            costWarningSent = true;
            sysLog(
              `[BUDGET WARNING] Total task cost ($${totalTaskCost.toFixed(4)}) has reached 80% of maxCost limit ($${task.maxCost.toFixed(4)}).`
            );
            logOrchestratorEvent(
              `Task [${task.id.slice(0, 8)}] cost warning: $${totalTaskCost.toFixed(4)} of $${task.maxCost.toFixed(4)} limit reached.`,
              "warn"
            );
          }
        }
        continue;
      }
      await handleAgentEvent(event, run.id, task.id, db, hub, () => {
        lastActivity = Date.now();
      });
    }

    if (abort.signal.aborted)
      throw new Error(stalledDueToInactivity ? "Agent stalled" : "Agent timed out");

    if (agentExitCode !== null && agentExitCode !== 0) {
      throw new Error(`Agent exited with code ${agentExitCode}`);
    }

    if (isRemoteSession) {
      sysLog(
        "Turn completed. Workspace preserved; waiting for your next message. Validation is performed by the agent when requested."
      );
      const completed = db.runs.updateStatus(run.id, "completed", {
        finished_at: new Date().toISOString(),
        exit_code: 0,
      });
      if (capturedCostStats) db.runs.updateCostStats(run.id, capturedCostStats);
      const idleTask = db.tasks.update(task.id, { status: "backlog" });
      hub.flushLogs(task.id);
      if (completed)
        hub.broadcastAll({ type: "run_updated", run: sanitizeRunForExternal(db, completed) });
      if (idleTask) hub.broadcastAll({ type: "task_updated", task: idleTask });
      logAgentFinish(task.id, "completed", "turn complete");
      return;
    }

    sysLog(`Running deterministic validation, max attempts: ${FINAL_VALIDATOR_MAX_ATTEMPTS}...`);
    setRunPhase("validating");
    let validatorPassed = false;
    const repairHistory: string[] = [];
    const failureSignatures = new Set<string>();

    for (let attempt = 1; attempt <= FINAL_VALIDATOR_MAX_ATTEMPTS; attempt += 1) {
      validatorAttempts = attempt;
      setRunPhase(
        "validating",
        {
          message: `Validation attempt ${attempt}/${FINAL_VALIDATOR_MAX_ATTEMPTS}`,
        },
        false
      );
      sysLog(`Deterministic validation attempt ${attempt}/${FINAL_VALIDATOR_MAX_ATTEMPTS}...`);
      latestVerification = await runDeterministicVerification("Deterministic validation", {
        attempt,
      });

      if (latestVerification.passed) {
        validatorPassed = true;
        sysLog(`Deterministic validation passed on attempt ${attempt} ✓`);
        break;
      }

      const failedResult = latestVerification.results.find((r) => !r.passed);
      const failureSignature = failedResult
        ? `${failedResult.command}\n${failedResult.exitCode}\n${failedResult.stdout.trim()}\n${failedResult.stderr.trim()}`
        : "unknown";

      if (failureSignatures.has(failureSignature)) {
        sysLog(
          `[LOOP DETECTED] Validation failed with the exact same output as a previous attempt. Aborting to prevent infinite retry cycle.`
        );
        db.runs.updateStateSnapshot(run.id, "stalled");
        break;
      }
      failureSignatures.add(failureSignature);

      if (attempt < FINAL_VALIDATOR_MAX_ATTEMPTS) {
        const failedResult = latestVerification.results.find((r) => !r.passed);
        const failedSummary = failedResult
          ? `[${attempt}] ${failedResult.name}: exit ${failedResult.exitCode}`
          : `[${attempt}] unknown failure`;
        repairHistory.push(failedSummary);
        const memoryContext =
          repairHistory.length > 0
            ? `Previous repair attempts (to avoid repeating same fix):\n${repairHistory.join("\n")}`
            : undefined;

        sysLog("Deterministic validation failed. Launching targeted repair loop...");
        setRunPhase("fixing", {
          validationCommands: [...latestVerification.commands],
          validationSummary: latestVerification.summary,
        });
        let repairExitCode: number | null = null;
        const repairPrompt = buildValidationRepairPrompt(task, latestVerification, memoryContext);

        let activeModel = model;
        if (attempt > 1) {
          const escalated = escalateModel(model);
          if (escalated && escalated !== model) {
            sysLog(
              `[MODEL ESCALATION] Escalating engine model from ${model} to ${escalated} for attempt ${attempt} to resolve validation failure.`
            );
            activeModel = escalated;
          }
        }

        for await (const event of engine.execute(repairPrompt, wtPath, {
          runId: run.id,
          signal: abort.signal,
          model: activeModel,
          litellmKey,
          litellmBaseUrl,
          nativeApiKeys,
          resumeSessionId: activeSessionId,
          mcpServers,
          skillDirs: skillsLoader?.skillDirs(),
        })) {
          if (abort.signal.aborted) break;
          if (event.type === "session" && event.sessionId) {
            activeSessionId = event.sessionId;
            setRunPhase("fixing", {}, false);
          }
          if (event.type === "complete") {
            repairExitCode = event.exitCode ?? 0;
            continue;
          }
          if (event.type === "cost" && event.costStats) {
            capturedCostStats = event.costStats;
            const activeModelName = activeModel || model || engine.name;
            if (!accumulatedTokenUsage[activeModelName]) {
              accumulatedTokenUsage[activeModelName] = {
                total_tokens: 0,
                input_tokens: 0,
                output_tokens: 0,
                input_cost: 0,
                output_cost: 0,
                total_cost: 0,
              };
            }
            const currentStats = event.costStats;
            const mUsage = accumulatedTokenUsage[activeModelName];
            mUsage.total_tokens = Math.max(mUsage.total_tokens, currentStats.total_tokens || 0);
            mUsage.input_tokens = Math.max(mUsage.input_tokens, currentStats.input_tokens || 0);
            mUsage.output_tokens = Math.max(mUsage.output_tokens, currentStats.output_tokens || 0);
            if (currentStats.input !== undefined)
              mUsage.input_cost = Math.max(mUsage.input_cost || 0, currentStats.input / 1_000_000);
            if (currentStats.output !== undefined)
              mUsage.output_cost = Math.max(
                mUsage.output_cost || 0,
                currentStats.output / 1_000_000
              );
            mUsage.total_cost = (mUsage.input_cost || 0) + (mUsage.output_cost || 0);
            db.runs.updateTokenUsage(run.id, accumulatedTokenUsage);

            if (task.maxCost !== undefined && task.maxCost !== null && task.maxCost > 0) {
              let currentRunCost = 0;
              for (const key of Object.keys(accumulatedTokenUsage)) {
                currentRunCost += accumulatedTokenUsage[key].total_cost || 0;
              }

              const runs = db.runs.listByTask(task.id);
              let otherRunsCost = 0;
              for (const r of runs) {
                if (r.id !== run.id && r.tokenUsage) {
                  for (const modelUsage of Object.values(r.tokenUsage) as any[]) {
                    otherRunsCost += modelUsage.total_cost || 0;
                  }
                }
              }

              const totalTaskCost = otherRunsCost + currentRunCost;

              if (totalTaskCost >= task.maxCost) {
                sysLog(
                  `[BUDGET EXCEEDED] Total task cost ($${totalTaskCost.toFixed(4)}) exceeded maxCost limit ($${task.maxCost.toFixed(4)}). Aborting...`
                );
                abort.abort();
              } else if (totalTaskCost >= task.maxCost * 0.8 && !costWarningSent) {
                costWarningSent = true;
                sysLog(
                  `[BUDGET WARNING] Total task cost ($${totalTaskCost.toFixed(4)}) has reached 80% of maxCost limit ($${task.maxCost.toFixed(4)}).`
                );
                logOrchestratorEvent(
                  `Task [${task.id.slice(0, 8)}] cost warning: $${totalTaskCost.toFixed(4)} of $${task.maxCost.toFixed(4)} limit reached.`,
                  "warn"
                );
              }
            }
            continue;
          }
          await handleAgentEvent(event, run.id, task.id, db, hub, () => {
            lastActivity = Date.now();
          });
        }

        if (abort.signal.aborted)
          throw new Error(stalledDueToInactivity ? "Agent stalled" : "Agent timed out");

        if (repairExitCode !== null && repairExitCode !== 0) {
          throw new Error(`Validation repair loop exited with code ${repairExitCode}`);
        }
      }
    }

    if (!validatorPassed) {
      throw new Error(
        `Deterministic validation failed after ${FINAL_VALIDATOR_MAX_ATTEMPTS} attempts (${latestVerification?.summary ?? "no summary"})`
      );
    }

    const baseBranch = task.baseBranch || repo.defaultBranch;

    // M6: Post-run evaluator — grade completeness against the task spec
    if (litellmBaseUrl && litellmKey) {
      try {
        setRunPhase("evaluating");
        const grade = await runPostRunEvaluator(
          task.title,
          plannerSpec ?? task.description ?? "",
          wtPath,
          baseBranch,
          litellmBaseUrl,
          litellmKey
        );
        if (grade) {
          sysLog(
            `Evaluator grade: ${grade.score}/10 — ${grade.pass ? "PASS ✓" : "BELOW THRESHOLD ⚠"}`
          );
          sysLog(`Evaluator feedback: ${grade.feedback}`);

          if (!grade.pass) {
            // Send feedback to generator for one improvement loop
            sysLog("Evaluator: below threshold — running improvement loop...");
            setRunPhase("fixing", { message: "Applying evaluator feedback" });
            const improvementPrompt = [
              "You are continuing an autonomous coding task after an evaluator found gaps.",
              "Apply the evaluator feedback below to improve the implementation.",
              "",
              "Rules:",
              "- Only address the specific gaps mentioned. Do NOT rewrite unrelated code.",
              "- If a suggested change is not applicable, skip it and continue.",
              "- Do not push or open PR. Only modify files.",
              "",
              `Task: ${task.title}`,
              task.description ? `Description: ${task.description}` : "",
              "",
              "Evaluator feedback:",
              grade.feedback,
            ]
              .filter(Boolean)
              .join("\n");

            for await (const event of engine.execute(improvementPrompt, wtPath, {
              runId: run.id,
              signal: abort.signal,
              model,
              litellmKey,
              litellmBaseUrl,
              nativeApiKeys,
              resumeSessionId: activeSessionId,
              mcpServers,
            })) {
              if (abort.signal.aborted) break;
              if (event.type === "session" && event.sessionId) {
                activeSessionId = event.sessionId;
              }
              if (event.type === "complete") continue;
              await handleAgentEvent(event, run.id, task.id, db, hub, () => {
                lastActivity = Date.now();
              });
            }
            if (abort.signal.aborted)
              throw new Error(
                stalledDueToInactivity
                  ? "Agent stalled"
                  : timedOut
                    ? "Agent timed out"
                    : "Cancelled"
              );

            if (await git.hasChanges(wtPath)) {
              await git.commitAll(wtPath, `fix: address evaluator feedback for ${task.title}`);
              sysLog("Evaluator improvement committed ✓");
            }
          }
        }
      } catch (err: any) {
        sysLog(`Evaluator: failed (${err.message}), continuing`);
      }
    }

    if (await git.hasChanges(wtPath)) {
      sysLog("Committing changes...");
      await git.commitAll(wtPath, `feat: ${task.title}`);
      sysLog("Changes committed ✓");
    }

    if (!(await git.hasCommitsAhead(wtPath, baseBranch))) throw new Error("Agent made no changes");

    setRunPhase("validating", { message: "Pre-review deterministic validation" });
    await runDeterministicVerification("Pre-review validation");

    if (REVIEW_ENABLED) {
      sysLog("Running review pipeline...");
      setRunPhase("reviewing");
      const reviewResult = await runReviewPipeline(
        task,
        run,
        wtPath,
        baseBranch,
        db,
        hub,
        (_rid, _tid, content) => sysLog(content),
        engine.name,
        model,
        litellmKey,
        litellmBaseUrl,
        nativeApiKeys
      );
      recordTaskArtifact(db, task, run, {
        kind: "other",
        title: "Review summary",
        uri: `run:${run.id}:review`,
        metadata: {
          blockers: reviewResult.blockers,
          actionableFindings: reviewResult.actionableFindings,
          docsFindings: reviewResult.docsFindings,
        },
      });

      // M4.2: Persist review findings to DB
      reviewBlockerCount = reviewResult.blockers.length;
      reviewWarningCount = reviewResult.actionableFindings.length;
      for (const finding of reviewResult.blockers) {
        try {
          db.findings.create({
            runId: run.id,
            taskId: task.id,
            repoId: task.repoId,
            persona: extractPersona(finding),
            severity: "blocker",
            content: finding,
          });
        } catch {
          /* non-fatal */
        }
      }
      for (const finding of reviewResult.actionableFindings) {
        try {
          db.findings.create({
            runId: run.id,
            taskId: task.id,
            repoId: task.repoId,
            persona: extractPersona(finding),
            severity: "warning",
            content: finding,
          });
        } catch {
          /* non-fatal */
        }
      }
      for (const finding of reviewResult.docsFindings) {
        try {
          db.findings.create({
            runId: run.id,
            taskId: task.id,
            repoId: task.repoId,
            persona: "docs",
            severity: "info",
            content: finding,
          });
        } catch {
          /* non-fatal */
        }
      }

      if (REVIEW_AUTO_APPLY && reviewResult.actionableFindings.length > 0) {
        sysLog(
          `Applying ${reviewResult.actionableFindings.length} review suggestion(s) automatically...`
        );
        setRunPhase("fixing", { message: "Applying review suggestions" });
        let autofixExitCode: number | null = null;
        const autofixPrompt = buildReviewAutofixPrompt(task, reviewResult.actionableFindings);
        for await (const event of engine.execute(autofixPrompt, wtPath, {
          runId: run.id,
          signal: abort.signal,
          model,
          litellmKey,
          litellmBaseUrl,
          nativeApiKeys,
          resumeSessionId: activeSessionId,
          mcpServers,
        })) {
          if (abort.signal.aborted) break;
          if (event.type === "session" && event.sessionId) {
            activeSessionId = event.sessionId;
          }
          if (event.type === "complete") {
            autofixExitCode = event.exitCode ?? 0;
            continue;
          }
          await handleAgentEvent(event, run.id, task.id, db, hub, () => {
            lastActivity = Date.now();
          });
        }

        if (abort.signal.aborted)
          throw new Error(stalledDueToInactivity ? "Agent stalled" : "Agent timed out");

        if (autofixExitCode !== null && autofixExitCode !== 0) {
          throw new Error(`Review auto-apply exited with code ${autofixExitCode}`);
        }

        if (await git.hasChanges(wtPath)) {
          await git.commitAll(wtPath, `chore: apply review suggestions for ${task.title}`);
          sysLog("Review suggestions applied and committed ✓");
          setRunPhase("validating", { message: "Post-review deterministic validation" });
          await runDeterministicVerification("Post-review validation");
        } else {
          sysLog("No file changes produced by review auto-apply.");
        }
      }

      if (DOCS_AUTO_APPLY) {
        sysLog("Running docs finishing step...");
        setRunPhase("fixing", { message: "Finishing task documentation" });
        let docsExitCode: number | null = null;
        const docsPrompt = buildDocsAutofixPrompt(task, reviewResult.docsFindings);
        for await (const event of engine.execute(docsPrompt, wtPath, {
          runId: run.id,
          signal: abort.signal,
          model,
          litellmKey,
          litellmBaseUrl,
          nativeApiKeys,
          resumeSessionId: activeSessionId,
          mcpServers,
        })) {
          if (abort.signal.aborted) break;
          if (event.type === "session" && event.sessionId) {
            activeSessionId = event.sessionId;
          }
          if (event.type === "complete") {
            docsExitCode = event.exitCode ?? 0;
            continue;
          }
          await handleAgentEvent(event, run.id, task.id, db, hub, () => {
            lastActivity = Date.now();
          });
        }

        if (abort.signal.aborted)
          throw new Error(stalledDueToInactivity ? "Agent stalled" : "Agent timed out");
        if (docsExitCode !== null && docsExitCode !== 0) {
          sysLog(
            `Docs step exited with code ${docsExitCode} — screenshot may be unavailable; continuing with available docs.`
          );
        }

        if (await git.hasChanges(wtPath)) {
          await git.commitAll(wtPath, `docs: add implementation notes for ${task.title}`);
          recordTaskArtifact(db, task, run, {
            kind: "docs",
            title: "Implementation notes",
            uri: buildAssetBlobUrl(repo.url, branch, docsRelativePath(task)),
            metadata: { path: docsRelativePath(task) },
          });
          sysLog("Docs step applied and committed ✓");
          setRunPhase("validating", { message: "Post-docs deterministic validation" });
          await runDeterministicVerification("Post-docs validation");
        } else {
          sysLog("Docs step finished with no file changes.");
        }
      }

      if (reviewResult.blockers.length > 0 && REVIEW_STRICT)
        throw new Error(`Review blockers: ${reviewResult.blockers.join(", ")}`);
    }

    try {
      const diffFiles = await git.diffSummary(baseBranch, "HEAD", { cwd: wtPath });
      recordTaskArtifact(db, task, run, {
        kind: "other",
        title: "Diff summary",
        uri: `run:${run.id}:diff`,
        metadata: {
          baseBranch,
          totalAdditions: diffFiles.reduce((sum, file) => sum + file.additions, 0),
          totalDeletions: diffFiles.reduce((sum, file) => sum + file.deletions, 0),
          files: diffFiles.map((file) => ({
            path: file.path,
            additions: file.additions,
            deletions: file.deletions,
          })),
        },
      });
    } catch {
      // Diff artifacts are helpful but non-fatal.
    }

    db.tasks.updateField(task.id, "branch_name", branch);
    let prUrl: string | null = null;

    // Routines only publish when the stored toggle says so: the scheduled run
    // turns it into a `routine_toggle` grant before the push (issue #262).
    const routine = db.schedules.getByTaskId(task.id);
    let routineGrant: PrGrantRow | null = null;
    if (routine) {
      routineGrant = findActiveGrant(db, task.id, {
        repoId: repo.id,
        headBranch: branch,
        targetBranch: baseBranch,
      });
      if (!routineGrant && routine.openPr) {
        const owner = repo.workspaceId
          ? db.raw
              .query<{ owner_account_id: string | null }, [string]>(
                "SELECT owner_account_id FROM workspaces WHERE id = ?"
              )
              .get(repo.workspaceId)?.owner_account_id
          : null;
        routineGrant = grantPr(db, {
          taskId: task.id,
          accountId: owner ?? null,
          source: "routine_toggle",
          turnId: run.id,
          repoId: repo.id,
          headBranch: branch,
          targetBranch: baseBranch,
        });
      }
    }

    // Check if the model already created a PR via GitHub MCP tool
    const runLogs = db.logs.listByRun(run.id);
    for (const log of runLogs) {
      const match = (log.content ?? "").match(/https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/);
      if (match) {
        prUrl = match[0];
        db.tasks.updateField(task.id, "pr_url", prUrl);
        sysLog(`PR detected from agent output: ${prUrl}`);
        break;
      }
    }

    try {
      setRunPhase("pr_creating");
      if (routine && !routineGrant) {
        throw new Error(
          'routine has "Abrir PR ao final" off; the branch is kept and no PR was opened'
        );
      }
      // Sync with base before push to avoid opening a PR with conflicts
      sysLog(`Syncing with origin/${baseBranch} before PR...`);
      const preSyncResult = await git.syncWithBase(wtPath, baseBranch);
      if (preSyncResult.ok) {
        sysLog(`Pre-PR sync with origin/${baseBranch} ✓`);
      } else {
        sysLog(`Pre-PR sync warning: ${preSyncResult.message} — pushing anyway`);
      }
      sysLog("Pushing branch to origin...");
      await git.push(wtPath, branch);
      recordTaskArtifact(db, task, run, {
        kind: "branch",
        title: "Pushed branch",
        uri: branch,
        metadata: { baseBranch },
      });
      sysLog("Branch pushed ✓");

      sysLog("Creating pull request...");

      if (task.pendingApproval) {
        sysLog("Task requires human approval before PR creation");
        hub.broadcastAll({
          type: "task_approval_pending",
          taskId: task.id,
          message: `Task "${task.title}" is awaiting human approval before PR creation.`,
        });
        hub.broadcastToTask(task.id, {
          type: "execution_event",
          taskId: task.id,
          runId: run.id,
          event: {
            id: `${Date.now()}-approval`,
            runId: run.id,
            taskId: task.id,
            type: "approval",
            content: "Awaiting human approval before PR creation",
            timestamp: new Date().toISOString(),
          },
        });
        db.tasks.update(task.id, { status: "review", pendingApproval: true });
        const pendingTask = db.tasks.getById(task.id);
        hub.broadcastAll({
          type: "task_updated",
          task: pendingTask ?? { ...task, status: "review", pendingApproval: true },
        });

        const completedRun = db.runs.updateStatus(run.id, "completed", {
          finished_at: new Date().toISOString(),
          exit_code: 0,
        });
        if (capturedCostStats) db.runs.updateCostStats(run.id, capturedCostStats);
        hub.flushLogs(task.id);
        if (completedRun)
          hub.broadcastAll({ type: "run_updated", run: sanitizeRunForExternal(db, completedRun) });
        logAgentFinish(task.id, "completed", "Awaiting human approval");
        orchestrator?.unblockDependents(task.id);
        return;
      }

      if (!prUrl) {
        // Evidence is pushed only once the PR is really being opened (after approval).
        const prBody = [
          await buildPRBody(task, wtPath, repo.url, branch),
          await prEvidenceSection(wtPath, repo.url, branch, git, sysLog),
        ].join("\n\n");
        prUrl = await git.createPR(wtPath, repo.url, branch, task.title, prBody, baseBranch);
        db.tasks.updateField(task.id, "pr_url", prUrl);
      }
      recordTaskArtifact(db, task, run, {
        kind: "pull_request",
        title: "Pull request",
        uri: prUrl,
        metadata: { branch, baseBranch },
      });
      prCreated = true;
      if (routineGrant) consumeGrant(db, routineGrant.id);
      sysLog(`PR: ${prUrl}`);
    } catch (err: any) {
      sysLog(`Push/PR skipped: ${err.message || String(err)}`);
    }

    const updatedTask = db.tasks.update(task.id, { status: "review" });
    const completedRun = db.runs.updateStatus(run.id, "completed", {
      finished_at: new Date().toISOString(),
      exit_code: 0,
    });
    if (capturedCostStats) {
      db.runs.updateCostStats(run.id, capturedCostStats);
    }
    // Flush any pending log batches before broadcasting terminal state
    hub.flushLogs(task.id);
    if (completedRun)
      hub.broadcastAll({ type: "run_updated", run: sanitizeRunForExternal(db, completedRun) });
    if (updatedTask) hub.broadcastAll({ type: "task_updated", task: updatedTask });
    logAgentFinish(task.id, "completed", prUrl ? `PR: ${prUrl}` : "no PR");

    // Telegram: notify on task completion
    {
      const telegram = createTelegramNotifier(db);
      if (telegram.isConfigured()) {
        const repo = db.repos.getById(task.repoId);
        const isConflict = task.tags?.includes("conflict-resolution");
        const emoji = prUrl ? "✅" : "🏁";
        const header = isConflict
          ? `${emoji} <b>Merge conflicts resolved!</b>`
          : prUrl
            ? `${emoji} <b>Task completed with PR</b>`
            : `${emoji} <b>Task completed</b>`;
        telegram
          .send(
            `${header}\n\n` +
              `<b>Task:</b> ${task.title.slice(0, 80)}\n` +
              `<b>Repo:</b> ${repo?.name ?? task.repoId}\n` +
              `<b>Branch:</b> <code>${task.branchName ?? "?"}</code>\n` +
              (prUrl ? `<b>PR:</b> <a href="${prUrl}">${prUrl}</a>` : "")
          )
          .catch((e) => console.warn("[telegram] notify failed:", e));
      }
    }

    // Unblock any tasks that were waiting for this task to complete
    orchestrator?.unblockDependents(task.id);
  } catch (err: any) {
    const errMsg = err.message || String(err);
    const isCancelled = !timedOut && abort.signal.aborted;
    if (!isCancelled) {
      if (wtPath) {
        sysLog(`Workspace cleanup scheduled at ${wtPath}`);
      }
      if (errMsg.includes("Verification failed")) {
        sysLog("Verification failed. MR creation blocked for this run.");
      }
      sysLog(`Failed: ${errMsg}`);
    }
    const failedRun = db.runs.updateStatus(run.id, isCancelled ? "cancelled" : "failed", {
      finished_at: new Date().toISOString(),
      error_message: isCancelled ? null : errMsg,
    });
    db.tasks.update(task.id, { status: isCancelled ? "backlog" : "failed" });
    // Flush pending logs before broadcasting terminal state
    hub.flushLogs(task.id);
    if (failedRun)
      hub.broadcastAll({ type: "run_updated", run: sanitizeRunForExternal(db, failedRun) });
    const finalTask = db.tasks.getById(task.id);
    if (finalTask) hub.broadcastAll({ type: "task_updated", task: finalTask });
    logAgentFinish(task.id, isCancelled ? "cancelled" : "failed", errMsg);
  } finally {
    clearTimeout(timeoutId);
    clearInterval(monitorId);
    if (Object.keys(accumulatedTokenUsage).length > 0) {
      db.runs.updateTokenUsage(run.id, accumulatedTokenUsage);
    }

    // Conversational turns have no deterministic quality score or validation artifacts.
    if (!isRemoteSession) {
      // M5.2: Record run metrics
      try {
        const finalRun = db.runs.getById(run.id);
        const qualityScore = computeRunQualityScore({
          validatorAttempts: validatorAttempts ?? 0,
          reviewBlockers: reviewBlockerCount,
          reviewWarnings: reviewWarningCount,
          finalStatus: finalRun?.status ?? "failed",
          prCreated,
        });
        db.metrics.create({
          runId: run.id,
          taskId: task.id,
          repoId: task.repoId,
          engine: engine.name,
          model,
          matchedSkills: skillPayload?.skills.map((s) => s.name) ?? [],
          matchedRules: skillPayload?.rules.map((r) => r.name) ?? [],
          durationMs: Date.now() - runStartTime,
          validatorAttempts: validatorAttempts ?? 0,
          reviewBlockers: reviewBlockerCount,
          reviewWarnings: reviewWarningCount,
          finalStatus: finalRun?.status ?? "failed",
          prCreated,
        });
        db.runs.updateStateSnapshot(
          run.id,
          ((finalRun?.currentStatus as RunPhase | null) ?? "reviewing") as RunPhase,
          {
            branch,
            worktreePath: wtPath ?? null,
            sessionId: activeSessionId ?? null,
            validatorAttempts,
            qualityScore,
          }
        );
        recordTaskArtifact(db, task, run, {
          kind: "other",
          title: "Run summary",
          uri: `run:${run.id}:summary`,
          metadata: {
            finalStatus: finalRun?.status ?? "failed",
            branch,
            validatorAttempts,
            reviewBlockers: reviewBlockerCount,
            reviewWarnings: reviewWarningCount,
            prCreated,
            qualityScore,
          },
        });
        const reflection = [
          `Final status ${finalRun?.status ?? "failed"} with quality score ${qualityScore}.`,
          latestVerification?.summary ? `Validation summary: ${latestVerification.summary}.` : "",
          reviewBlockerCount > 0
            ? `Review blockers remained at ${reviewBlockerCount}; address them before reusing the same flow.`
            : "Review blockers reached zero before handoff.",
          prCreated
            ? "A pull request was created successfully."
            : "No pull request was created in this run.",
        ]
          .filter(Boolean)
          .join(" ");
        recordTaskArtifact(db, task, run, {
          kind: "replay",
          title: "Validation replay",
          uri: `run:${run.id}:replay`,
          metadata: {
            validationCommands: latestVerification?.commands ?? [],
            validationSummary: latestVerification?.summary ?? null,
            validatorAttempts,
            finalStatus: finalRun?.status ?? "failed",
            branch,
            qualityScore,
          },
        });
        recordTaskArtifact(db, task, run, {
          kind: "reflection",
          title: "Run reflection",
          uri: `run:${run.id}:reflection`,
          metadata: {
            reflection,
            finalStatus: finalRun?.status ?? "failed",
            qualityScore,
          },
        });
        const memories = await memoryService.appendRunSummary(task, {
          runId: run.id,
          finalStatus: finalRun?.status ?? "failed",
          qualityScore,
          validatorAttempts: validatorAttempts ?? 0,
          reviewBlockers: reviewBlockerCount,
          reviewWarnings: reviewWarningCount,
          validationSummary: latestVerification?.summary ?? null,
          validationCommands: [...(latestVerification?.commands ?? [])],
          branch,
          prCreated,
          reflection,
        });
        recordTaskArtifact(db, task, run, {
          kind: "memory",
          title: "Memory snapshot",
          uri: `run:${run.id}:memory`,
          metadata: {
            taskMemoryId: memories.taskMemory.id,
            sharedMemoryId: memories.sharedMemory.id,
          },
        });
      } catch {
        /* metrics recording is non-fatal */
      }
    }

    // M3.6: Cleanup engine-native context files
    for (const f of createdContextFiles) {
      try {
        await unlink(f);
      } catch {
        /* best effort */
      }
    }

    // Best-effort cleanup of the per-task LiteLLM virtual key.
    if (litellmTokenId) {
      const baseUrl = getLiteLLMBaseUrl(db.settings.get("litellm_base_url"));
      await deleteVirtualKey(litellmTokenId, baseUrl);
    }

    if (wtPath && !isRemoteSession) {
      // Run teardown scripts before removing worktree
      await runWorkspaceScripts("teardown", wtPath, repo.name, sysLog);

      try {
        await git.removeWorktree(barePath, wtPath);
      } catch {}
    }
    onFinish();
  }
}
