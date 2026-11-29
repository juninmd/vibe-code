import { useQuery } from "@tanstack/react-query";
import {
  MANUAL_TASK_TAG,
  REMOTE_SESSION_TAG,
  type RunToolItem,
  SUPERVISED_TAG,
} from "@vibe-code/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { withSupervised } from "./approvals";
import {
  DEMO_PROJECTS,
  demoReply,
  initialSessions,
  messagesFromLogs,
  projectFromRepo,
  type Session,
  sessionFromTask,
} from "./model";
import { useApprovals } from "./useApprovals";

const STORAGE = "vibe-unified-prototype-v1";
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
function readSessions(): Session[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
    if (
      Array.isArray(stored) &&
      stored.every(
        (s) =>
          typeof s.id === "string" &&
          typeof s.title === "string" &&
          Array.isArray(s.messages) &&
          Array.isArray(s.changes)
      )
    )
      return stored.map((s) => ({ ...s, status: s.status === "working" ? "waiting" : s.status }));
  } catch {
    /* Start from the candidate fixtures when storage is unavailable. */
  }
  return initialSessions();
}

export function useRemoteWorkspace() {
  const [source, setSource] = useState<"demo" | "server">(() =>
    new URLSearchParams(window.location.search).get("demo") === "1" ? "demo" : "server"
  );
  const [demoSessions, setDemoSessions] = useState(readSessions);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get("session") ?? "unified"
  );
  const navigationVersion = useRef(0);
  const [projectId, setProjectId] = useState("control");
  const [engine, setEngine] = useState(() => preferences().engine);
  const [model, setModel] = useState(() => preferences().model);
  const [effort, setEffort] = useState(() => preferences().effort);
  const pendingActions = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [sendError, setSendError] = useState<string | null>(null);
  const [branch, setBranch] = useState("main");
  /** Project (1 project : n repositories) of the next session and the branch its PR targets. */
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [prTargetBranch, setPrTargetBranch] = useState("main");
  /** Model chosen for the next turn of the open session (empty = keep the session's). */
  const [nextModel, setNextModel] = useState("");
  /** Engine that takes over the open session on the next turn (empty = keep the session's). */
  const [nextEngine, setNextEngine] = useState("");
  /** New sessions ask before edits and commands (OpenCode only). */
  const [supervised, setSupervisedState] = useState(() => readSupervised());
  const [savingDefault, setSavingDefault] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const server = source === "server";
  const data = useQuery({
    queryKey: ["unified-prototype", "server"],
    queryFn: async () => {
      const [repos, tasks] = await Promise.all([api.repos.list(), api.tasks.list()]);
      return { repos, tasks };
    },
    enabled: server,
    staleTime: 10_000,
    refetchInterval: server ? 3_000 : false,
    retry: false,
  });
  const [demoArchivedIds, setDemoArchivedIds] = useState<string[]>([]);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const projects = server ? (data.data?.repos ?? []).map(projectFromRepo) : DEMO_PROJECTS;
  const sessions = server
    ? (data.data?.tasks ?? []).filter((t) => t.status !== "archived").map(sessionFromTask)
    : demoSessions.filter((s) => !demoArchivedIds.includes(s.id));
  const archivedSessions = server
    ? (data.data?.tasks ?? []).filter((t) => t.status === "archived").map(sessionFromTask)
    : demoSessions.filter((s) => demoArchivedIds.includes(s.id));
  const selected = sessions.find((s) => s.id === selectedId) ?? null;
  const approvals = useApprovals(sessions, server);
  const project = projects.find((p) => p.id === (selected?.projectId ?? projectId)) ?? projects[0];
  const updatePending = (key: string, pending: boolean) => {
    if (pending) pendingActions.current.add(key);
    else pendingActions.current.delete(key);
    setPendingKeys(new Set(pendingActions.current));
  };
  const engines = useQuery({
    queryKey: ["prototype-engines"],
    queryFn: api.engines.list,
    enabled: server,
    staleTime: 60_000,
  });
  const branches = useQuery({
    queryKey: ["remote-branches", project?.id],
    queryFn: () => api.repos.branches(project?.id ?? ""),
    enabled: server && !!project && !selected,
    retry: false,
  });
  // A repository may belong to several projects; the session records which one.
  const projectCatalog = useQuery({
    queryKey: ["remote-projects"],
    queryFn: api.projects.list,
    enabled: server,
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
    enabled: server && !!selected,
    refetchInterval: server && selected?.status === "working" ? 1_000 : 5_000,
    retry: false,
  });
  const messages =
    server && selected
      ? messagesFromLogs(selected, history.data?.logs ?? [], history.data?.toolItems)
      : (selected?.messages ?? []);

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
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(demoSessions));
    } catch {
      /* Preview remains usable without persistence. */
    }
  }, [demoSessions]);
  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
    },
    []
  );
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
  const changeSource = (next: "demo" | "server") => {
    navigationVersion.current++;
    const url = new URL(window.location.href);
    if (next === "demo") url.searchParams.set("demo", "1");
    else url.searchParams.delete("demo");
    url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
    setSource(next);
    setSelectedId(next === "demo" ? "unified" : null);
    setProjectId(next === "demo" ? "control" : "");
    setBranch(next === "demo" ? "main" : "");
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
    if (server) {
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
        if (!engines.data)
          throw new Error("Aguarde o carregamento dos harnesses e tente novamente.");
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
            ...(conversational && supervised && engine === "opencode" ? [SUPERVISED_TAG] : []),
          ],
        });
        createdKey = `session:${task.id}`;
        updatePending(createdKey, true);
        // Open the created session before launch only if the user stayed on its draft.
        if (navigationVersion.current === sendVersion) {
          selectSession(task.id);
          sendVersion = navigationVersion.current;
        }
        await data.refetch();
        if (conversational) await api.tasks.launch(task.id);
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
    }
    const id = selected?.id ?? `demo-${crypto.randomUUID()}`;
    const message = {
      id: crypto.randomUUID(),
      role: "user" as const,
      text: prompt,
      at: new Date().toISOString(),
    };
    const current: Session = selected ?? {
      id,
      projectId: project.id,
      title: prompt.split("\n")[0].slice(0, 70),
      description: prompt,
      status: "waiting",
      engine,
      model: model || "Modelo padrão",
      effort,
      branch: branch || project.branch,
      updatedAt: new Date().toISOString(),
      messages: [],
      changes: [],
    };
    setDemoSessions((all) => [
      {
        ...current,
        status: "working",
        messages: [...current.messages, message],
        updatedAt: new Date().toISOString(),
      },
      ...all.filter((s) => s.id !== id),
    ]);
    setSelectedId(id);
    timers.current.set(
      id,
      setTimeout(() => {
        setDemoSessions((all) =>
          all.map((s) =>
            s.id === id
              ? {
                  ...s,
                  status: "waiting",
                  messages: [
                    ...s.messages,
                    {
                      id: crypto.randomUUID(),
                      role: "assistant",
                      text: demoReply(prompt),
                      at: new Date().toISOString(),
                    },
                  ],
                  updatedAt: new Date().toISOString(),
                }
              : s
          )
        );
        timers.current.delete(id);
      }, 850)
    );
    return true;
  };
  const stop = async () => {
    if (!selected || pendingActions.current.has(pendingKey)) return;
    if (server) {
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
      return;
    }
    const timer = timers.current.get(selected.id);
    if (timer) clearTimeout(timer);
    timers.current.delete(selected.id);
    setDemoSessions((all) =>
      all.map((s) => (s.id === selected.id ? { ...s, status: "waiting" } : s))
    );
  };
  /** Save the composer's engine/model as this project's default for new sessions. */
  const saveProjectDefault = async (clear = false) => {
    if (!server || !project) return;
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
    if (!server || !selected || selected.status === "working" || publishingIds.has(selected.id))
      return null;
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
    if (!selected || !server) return;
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
    if (!selected || !server) return null;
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
    if (!server) {
      setDemoArchivedIds((current) => (current.includes(id) ? current : [...current, id]));
      if (selectedId === id) setSelectedId(null);
      return;
    }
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
  /** Restore a previously archived session back to active. */
  const restoreSession = async (id: string) => {
    if (archivingId) return;
    setSendError(null);
    if (!server) {
      setDemoArchivedIds((current) => current.filter((item) => item !== id));
      return;
    }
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
    source,
    server,
    rewind,
    supervised,
    setSupervised,
    setSessionSupervised,
    approvals,
    projects,
    sessions,
    archivedSessions,
    archivingId,
    archiveSession,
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
    historyLoading: history.isLoading && server,
    historyError: history.error,
    refreshHistory: history.refetch,
    data,
    selectSession,
    newSession,
    changeSource,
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
