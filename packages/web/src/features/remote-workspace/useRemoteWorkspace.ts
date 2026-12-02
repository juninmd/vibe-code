import { useQuery } from "@tanstack/react-query";
import {
  MANUAL_TASK_TAG,
  REMOTE_SESSION_TAG,
  RENAMED_TAG,
  type RunToolItem,
  SUPERVISED_TAG,
} from "@vibe-code/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { useWebSocket } from "../../hooks/useWebSocket";
import { withSupervised } from "./approvals";
import type { ContextUsage } from "./contextMeterMath";
import { applyLiveText, type LivePart, withLiveParts } from "./liveText";
import { messagesFromLogs, projectFromRepo, sessionFromTask } from "./model";
import { latestTodos } from "./todos";
import { useApprovals } from "./useApprovals";
import { useQuestions } from "./useQuestions";

const SUPERVISED_KEY = "rw-supervised";
const TOOL_ITEM_PAGE = 200;
const MAX_TOOL_ITEM_PAGES = 10;

/** Every typed tool call of a run, page by page. Older runs have none, so a failure is not an error. */
async function allToolItems(runId: string): Promise<RunToolItem[]> {
  const items: RunToolItem[] = [];
  try {
    for (let after = 0, pages = 0; pages < MAX_TOOL_ITEM_PAGES; pages++) {
      const page = await api.runs.toolItems(runId, after, TOOL_ITEM_PAGE);
      items.push(...page);
      if (page.length < TOOL_ITEM_PAGE) break;
      after = page[page.length - 1].id;
    }
  } catch {
    return [];
  }
  return items;
}

function readSupervised(): boolean {
  try {
    return localStorage.getItem(SUPERVISED_KEY) === "1";
  } catch {
    return false;
  }
}

function preferences(): { engine: string; model: string; effort: string } {
  try {
    return {
      engine: "opencode",
      model: "",
      effort: "",
      ...JSON.parse(localStorage.getItem("vibe-prototype-harness") ?? "{}"),
    };
  } catch {
    return { engine: "opencode", model: "", effort: "" };
  }
}
export function useRemoteWorkspace() {
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("session")
  );
  const navigationVersion = useRef(0);
  const [projectId, setProjectId] = useState("");
  const [engine, setEngine] = useState(() => preferences().engine);
  const [model, setModel] = useState(() => preferences().model);
  const [effort, setEffort] = useState(() => preferences().effort);
  const pendingActions = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** Sessions whose launch failed after the task existed: the list offers Retry. */
  const [launchErrors, setLaunchErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const setLaunchError = (id: string, message: string | null) =>
    setLaunchErrors((current) => {
      const next = new Map(current);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  const [sendError, setSendError] = useState<string | null>(null);
  const [branch, setBranch] = useState("main");
  /** Project (1 project : n repositories) of the next session and the branch its PR targets. */
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [prTargetBranch, setPrTargetBranch] = useState("main");
  /** Model chosen for the next turn of the open session (empty = keep the session's). */
  const [nextModel, setNextModel] = useState("");
  /** Engine that takes over the open session on the next turn (empty = keep the session's). */
  const [nextEngine, setNextEngine] = useState("");
  /** Global default (Settings → Agentes): new sessions ask before edits and commands (OpenCode only). */
  const [supervised, setSupervisedState] = useState(() => readSupervised());
  /** Override for the next new session only; null follows the global default. */
  const [draftSupervised, setDraftSupervised] = useState<boolean | null>(null);
  const [savingDefault, setSavingDefault] = useState(false);
  const data = useQuery({
    queryKey: ["unified-prototype", "server"],
    queryFn: async () => {
      const [repos, tasks] = await Promise.all([api.repos.list(), api.tasks.list()]);
      return { repos, tasks };
    },
    staleTime: 10_000,
    refetchInterval: 3_000,
    retry: false,
  });
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const projects = (data.data?.repos ?? []).map(projectFromRepo);
  const sessions = (data.data?.tasks ?? [])
    .filter((t) => t.status !== "archived")
    .map(sessionFromTask);
  const archivedSessions = (data.data?.tasks ?? [])
    .filter((t) => t.status === "archived")
    .map(sessionFromTask);
  const selected = sessions.find((s) => s.id === selectedId) ?? null;
  const approvals = useApprovals(sessions);
  const questions = useQuestions(sessions);
  const project = projects.find((p) => p.id === (selected?.projectId ?? projectId)) ?? projects[0];
  const updatePending = (key: string, pending: boolean) => {
    if (pending) pendingActions.current.add(key);
    else pendingActions.current.delete(key);
    setPendingKeys(new Set(pendingActions.current));
  };
  const engines = useQuery({
    queryKey: ["prototype-engines"],
    queryFn: api.engines.list,
    staleTime: 60_000,
  });
  const branches = useQuery({
    queryKey: ["remote-branches", project?.id],
    queryFn: () => api.repos.branches(project?.id ?? ""),
    enabled: !!project && !selected,
    retry: false,
  });
  // A repository may belong to several projects; the session records which one.
  const projectCatalog = useQuery({
    queryKey: ["remote-projects"],
    queryFn: api.projects.list,
    staleTime: 30_000,
    retry: false,
  });
  const repoProjects = (projectCatalog.data ?? []).filter((item) =>
    item.repoIds.includes(project?.id ?? "")
  );
  const activeProject =
    repoProjects.find((item) => item.id === activeProjectId) ?? repoProjects[0] ?? null;
  const repositoryDraftId = `new-${project?.id}`;
  const newDraftId = activeProject
    ? `new-project:${JSON.stringify([project?.id, activeProject.id])}`
    : repositoryDraftId;
  const draftId = selected?.id ?? newDraftId;
  // Recover drafts stored before project-specific keys from the default destination.
  const legacyDraftId =
    !selected && activeProject && activeProject.id === repoProjects[0]?.id
      ? repositoryDraftId
      : undefined;
  const pendingKey = selected ? `session:${selected.id}` : `draft:${newDraftId}`;
  const sending = pendingKeys.has(pendingKey);
  const selectDraftProject = (id: string) => {
    if (id === activeProject?.id) return;
    navigationVersion.current++;
    setSendError(null);
    setActiveProjectId(id);
  };
  // Text and reasoning stream over the socket; the poll below fills in what the stream missed.
  const [liveParts, setLiveParts] = useState<ReadonlyMap<string, LivePart>>(new Map());
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const socket = useWebSocket((msg) => {
    if (!selectedId) return;
    setLiveParts((parts) => applyLiveText(parts, msg, selectedId));
    if (msg.type === "agent_usage" && msg.taskId === selectedId) setUsage(msg);
  });
  const { connected: socketConnected, subscribe, unsubscribe } = socket;
  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribe/unsubscribe are stable callbacks.
  useEffect(() => {
    setLiveParts(new Map());
    setUsage(null);
    if (!selectedId || !socketConnected) return;
    subscribe(selectedId);
    return () => unsubscribe(selectedId);
  }, [selectedId, socketConnected]);
  // A new turn starts clean: a part an aborted turn never finished must not come back.
  const working = selected?.status === "working";
  useEffect(() => {
    if (working) setLiveParts(new Map());
  }, [working]);
  const history = useQuery({
    queryKey: ["unified-prototype", "logs", selectedId],
    queryFn: async () => {
      if (!selectedId) return { logs: [], toolItems: [] };
      // Rewound turns were undone: they leave the conversation.
      const runs = (await api.tasks.runs(selectedId))
        .filter((run) => !run.rewoundAt)
        .slice(0, 5)
        .reverse();
      const [logs, toolItems] = await Promise.all([
        Promise.all(runs.map((run) => api.runs.logs(run.id))),
        Promise.all(runs.map((run) => allToolItems(run.id))),
      ]);
      return { logs: logs.flat(), toolItems: toolItems.flat() };
    },
    enabled: !!selected,
    refetchInterval: selected?.status === "working" ? 1_000 : 5_000,
    retry: false,
  });
  const messages = selected
    ? withLiveParts(
        messagesFromLogs(selected, history.data?.logs ?? [], history.data?.toolItems),
        liveParts,
        working
      )
    : [];

  // A new session starts with the project's default engine/model, like CC's per-repo default.
  const projectDefaultKey = `${project?.id ?? ""}|${project?.defaultEngine ?? ""}|${project?.defaultModel ?? ""}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: apply only when the project (or its default) changes.
  useEffect(() => {
    if (selectedId && sessions.some((s) => s.id === selectedId)) return;
    if (!project?.defaultModel && !project?.defaultEngine) return;
    if (project.defaultEngine) setEngine(project.defaultEngine);
    if (project.defaultModel) {
      const [base, variant] = project.defaultModel.split("#");
      setModel(base);
      setEffort(variant ?? "");
    }
  }, [projectDefaultKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: session-scoped state resets when switching sessions.
  useEffect(() => {
    setNextModel("");
    setNextEngine("");
    setSendError(null);
    setPublishErrorState(null);
  }, [selectedId]);
  useEffect(() => {
    try {
      localStorage.setItem("vibe-prototype-harness", JSON.stringify({ engine, model, effort }));
    } catch {
      /* Preferences are optional. */
    }
  }, [engine, model, effort]);
  const selectSession = (id: string) => {
    navigationVersion.current++;
    setSelectedId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("session", id);
    window.history.replaceState(null, "", url);
    const session = sessions.find((s) => s.id === id);
    if (session) setProjectId(session.projectId);
  };
  const newSession = (repoId?: string) => {
    navigationVersion.current++;
    setSelectedId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
    const targetId = repoId ?? selected?.projectId ?? project?.id ?? projectId;
    setProjectId(targetId);
    const nextBranch = projects.find((p) => p.id === targetId)?.branch ?? "main";
    setBranch(nextBranch);
    setPrTargetBranch(nextBranch);
  };
  const send = async (text: string) => {
    const prompt = text.trim();
    if (
      !prompt ||
      !project ||
      selected?.status === "working" ||
      pendingActions.current.has(pendingKey)
    )
      return false;
    let sendVersion = navigationVersion.current;
    let createdKey: string | undefined;
    updatePending(pendingKey, true);
    setSendError(null);
    try {
      if (selected) {
        await api.tasks.message(selected.id, prompt, {
          model: nextModel || undefined,
          engine: nextEngine || undefined,
        });
        if (navigationVersion.current === sendVersion) {
          setNextModel((current) => (current === nextModel ? "" : current));
          setNextEngine((current) => (current === nextEngine ? "" : current));
        }
        await Promise.all([data.refetch(), history.refetch()]);
        return true;
      }
      if (!engines.data) throw new Error("Aguarde o carregamento dos harnesses e tente novamente.");
      const conversational =
        engines.data?.find((item) => item.name === engine)?.supportsResume === true;
      const task = await api.tasks.create({
        repoId: project.id,
        ...(activeProject ? { projectId: activeProject.id } : {}),
        description: prompt,
        engine,
        ...(model
          ? {
              model: engine === "opencode" && effort ? `${model.split("#")[0]}#${effort}` : model,
            }
          : {}),
        startBranch: branch || project.branch,
        prTargetBranch: prTargetBranch || branch || project.branch,
        baseBranch: branch || project.branch,
        tags: [
          MANUAL_TASK_TAG,
          ...(conversational ? [REMOTE_SESSION_TAG] : []),
          ...(conversational && (draftSupervised ?? supervised) && engine === "opencode"
            ? [SUPERVISED_TAG]
            : []),
        ],
      });
      setDraftSupervised(null);
      createdKey = `session:${task.id}`;
      updatePending(createdKey, true);
      // Open the created session before launch only if the user stayed on its draft.
      if (navigationVersion.current === sendVersion) {
        selectSession(task.id);
        sendVersion = navigationVersion.current;
      }
      await data.refetch();
      if (conversational) {
        try {
          await api.tasks.launch(task.id);
        } catch (error) {
          setLaunchError(task.id, error instanceof Error ? error.message : String(error));
        }
      }
      await data.refetch();
      return true;
    } catch (error) {
      if (navigationVersion.current === sendVersion) {
        setSendError(error instanceof Error ? error.message : String(error));
      }
      return false;
    } finally {
      updatePending(pendingKey, false);
      if (createdKey) updatePending(createdKey, false);
    }
  };
  const stop = async () => {
    if (!selected || pendingActions.current.has(pendingKey)) return;
    const stopVersion = navigationVersion.current;
    updatePending(pendingKey, true);
    setSendError(null);
    try {
      await api.tasks.cancel(selected.id);
      await data.refetch();
    } catch (error) {
      if (navigationVersion.current === stopVersion) {
        setSendError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      updatePending(pendingKey, false);
    }
  };
  /** Save the composer's engine/model as this project's default for new sessions. */
  const saveProjectDefault = async (clear = false) => {
    if (!project) return;
    setSavingDefault(true);
    setSendError(null);
    try {
      await api.repos.updateDefaults(
        project.id,
        clear
          ? { defaultEngine: null, defaultModel: null }
          : {
              defaultEngine: engine,
              defaultModel: model ? (effort ? `${model}#${effort}` : model) : null,
            }
      );
      await data.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingDefault(false);
    }
  };
  const [publishingIds, setPublishingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [publishErrorState, setPublishErrorState] = useState<{
    sessionId: string;
    message: string;
  } | null>(null);
  const publishing = !!selected && publishingIds.has(selected.id);
  const publishError =
    selected && publishErrorState?.sessionId === selected.id ? publishErrorState.message : null;
  /** "Create PR": commit the session's work, push its branch and open/update the PR. */
  const createPullRequest = async () => {
    if (!selected || selected.status === "working" || publishingIds.has(selected.id)) return null;
    const targetId = selected.id;
    setPublishingIds((prev) => {
      const next = new Set(prev);
      next.add(targetId);
      return next;
    });
    setPublishErrorState((current) => (current?.sessionId === targetId ? null : current));
    try {
      const result = await api.tasks.pullRequest(targetId);
      await Promise.all([data.refetch(), history.refetch()]);
      return result;
    } catch (error) {
      setPublishErrorState({
        sessionId: targetId,
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    } finally {
      setPublishingIds((prev) => {
        if (!prev.has(targetId)) return prev;
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    }
  };
  const setSupervised = (on: boolean) => {
    setSupervisedState(on);
    try {
      localStorage.setItem(SUPERVISED_KEY, on ? "1" : "0");
    } catch {
      // A preference, not data.
    }
  };
  /** Applies to the open session's next turn, like switching mode in Claude Code. */
  const setSessionSupervised = async (on: boolean) => {
    if (!selected) return;
    setSendError(null);
    try {
      await api.tasks.update(selected.id, { tags: withSupervised(selected.tags ?? [], on) });
      await data.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
    }
  };
  /** Undo `runId` and later turns; resolves with the undone message, or null on failure. */
  const rewind = async (runId: string) => {
    if (!selected) return null;
    setSendError(null);
    try {
      const { message } = await api.tasks.rewind(selected.id, runId);
      await Promise.all([data.refetch(), history.refetch()]);
      return message;
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
      return null;
    }
  };
  /** Archive a session (removes from active sidebar; can be restored from Todas as sessões). */
  const archiveSession = async (id: string) => {
    if (archivingId) return;
    setSendError(null);
    setArchivingId(id);
    try {
      await api.tasks.update(id, { status: "archived" });
      if (selectedId === id) {
        setSelectedId(null);
        const url = new URL(window.location.href);
        url.searchParams.delete("session");
        window.history.replaceState(null, "", url);
      }
      await data.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
    } finally {
      setArchivingId(null);
    }
  };
  const forgetIfSelected = (ids: string[]) => {
    if (!selectedId || !ids.includes(selectedId)) return;
    setSelectedId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
  };
  /** Several sessions at once (multi-select); one refetch, failures reported together. */
  const changeMany = async (ids: string[], run: (id: string) => Promise<unknown>) => {
    setSendError(null);
    const results = await Promise.allSettled(ids.map(run));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) setSendError(`${failed} de ${ids.length} sessões não puderam ser alteradas.`);
    forgetIfSelected(ids);
    await data.refetch();
  };
  const archiveSessions = (ids: string[]) =>
    changeMany(ids, (id) => api.tasks.update(id, { status: "archived" }));
  const deleteSessions = (ids: string[]) => changeMany(ids, (id) => api.tasks.remove(id));
  const renameSession = async (id: string, title: string) => {
    setSendError(null);
    try {
      const tags = sessions.find((s) => s.id === id)?.tags ?? [];
      await api.tasks.update(id, { title, tags: [...new Set([...tags, RENAMED_TAG])] });
      await data.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
    }
  };
  const retryLaunch = async (id: string) => {
    updatePending(`session:${id}`, true);
    setLaunchError(id, null);
    try {
      await api.tasks.launch(id);
    } catch (error) {
      setLaunchError(id, error instanceof Error ? error.message : String(error));
    } finally {
      updatePending(`session:${id}`, false);
      await data.refetch();
    }
  };
  /** Restore a previously archived session back to active. */
  const restoreSession = async (id: string) => {
    if (archivingId) return;
    setSendError(null);
    setArchivingId(id);
    try {
      await api.tasks.update(id, { status: "backlog" });
      await data.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error));
    } finally {
      setArchivingId(null);
    }
  };
  return {
    socketConnected,
    usage,
    todos: latestTodos(history.data?.toolItems ?? []),
    rewind,
    supervised,
    setSupervised,
    draftSupervised,
    setDraftSupervised,
    setSessionSupervised,
    approvals,
    questions,
    projects,
    sessions,
    archivedSessions,
    archivingId,
    creating: new Set(
      [...pendingKeys].filter((k) => k.startsWith("session:")).map((k) => k.slice(8))
    ),
    launchErrors,
    retryLaunch,
    archiveSession,
    archiveSessions,
    deleteSessions,
    renameSession,
    restoreSession,
    selected,
    project,
    projectId,
    engines,
    branches,
    setProjectId,
    engine,
    setEngine,
    model,
    setModel,
    effort,
    setEffort,
    sending,
    sendError,
    branch,
    setBranch,
    repoProjects,
    activeProject,
    setActiveProjectId: selectDraftProject,
    draftId,
    legacyDraftId,
    prTargetBranch,
    setPrTargetBranch,
    messages,
    logs: history.data?.logs ?? [],
    historyLoading: history.isLoading,
    historyError: history.error,
    refreshHistory: history.refetch,
    data,
    selectSession,
    newSession,
    send,
    stop,
    createPullRequest,
    nextModel,
    setNextModel,
    nextEngine,
    setNextEngine,
    saveProjectDefault,
    savingDefault,
    publishing,
    publishError,
  };
}
