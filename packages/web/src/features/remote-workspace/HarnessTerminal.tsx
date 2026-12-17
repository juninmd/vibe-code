import { useQuery } from "@tanstack/react-query";
import { HARNESS_ENGINES, type HarnessEngine, type WsServerMessage } from "@vibe-code/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api/client";
import { TaskTerminal, type TaskTerminalHandle } from "../../components/TaskTerminal";
import { useTerminalSocket } from "../../hooks/useTerminalSocket";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { LiveSessionTerminal } from "./LiveSessionTerminal";
import {
  buildLiveLogLines,
  MAX_LIVE_LOG_LINES,
  mergeRawLogEntries,
  type RawLogEntry,
  rawEntriesFromWsMessage,
  resolveDefaultTerminalMode,
} from "./liveLogStream";
import { ModelPicker } from "./ModelPicker";
import { ErrorNotice } from "./settings/feedback";
import { TerminalKeys } from "./TerminalKeys";
import type { useRemoteWorkspace } from "./useRemoteWorkspace";

export function HarnessTerminal({
  workspace,
}: {
  workspace: ReturnType<typeof useRemoteWorkspace>;
}) {
  const session = workspace.selected;
  const taskId = session?.id ?? "";
  const ref = useRef<TaskTerminalHandle>(null);
  const [model, setModel] = useState(
    session?.model && session.model !== "Modelo padrão" ? session.model : workspace.model
  );
  const [effort, setEffort] = useState(session?.effort ?? workspace.effort);
  // Follow model switches made in the conversation while this tab stays mounted.
  const sessionModel = session?.model && session.model !== "Modelo padrão" ? session.model : "";
  useEffect(() => {
    if (sessionModel) setModel(sessionModel);
  }, [sessionModel]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [showSkills, setShowSkills] = useState(false);
  const [manualSkills, setManualSkills] = useState<string[] | undefined>();
  const [autoSkills, setAutoSkills] = useState(false);
  const [mode, setMode] = useState<"live" | "pty">(() =>
    resolveDefaultTerminalMode({ ptyLive: false })
  );
  const userPickedMode = useRef(false);
  const [streamedEntries, setStreamedEntries] = useState<RawLogEntry[]>([]);
  const skills = useQuery({
    queryKey: ["prototype-skills", "terminal"],
    queryFn: api.skills.index,
    enabled: showSkills,
    retry: false,
  });
  const state = useQuery({
    queryKey: ["prototype-terminal", taskId],
    queryFn: () => api.terminal.state(taskId),
    enabled: !!taskId,
    refetchInterval: 5_000,
    retry: false,
  });
  const engine = state.data?.engine ?? session?.engine;
  const supported = HARNESS_ENGINES.includes(engine as HarnessEngine);
  const models = useQuery({
    queryKey: ["prototype-harness-models", engine],
    queryFn: () => api.engines.harnessModels(engine ?? ""),
    enabled: supported && !state.data?.live,
    staleTime: 60_000,
    retry: false,
  });
  const selectedModel = models.data?.find((entry) => entry.id === model);
  const selectedEffort = selectedModel?.efforts.includes(effort) ? effort : "";
  const handleWsMessage = useCallback(
    (message: WsServerMessage) => {
      const incoming = rawEntriesFromWsMessage(message, taskId);
      if (incoming.length === 0) return;
      setStreamedEntries((previous) => {
        const next = [...previous, ...incoming];
        return next.length > MAX_LIVE_LOG_LINES
          ? next.slice(next.length - MAX_LIVE_LOG_LINES)
          : next;
      });
    },
    [taskId]
  );
  const socket = useTerminalSocket(taskId, handleWsMessage);
  const live = state.data?.live ?? false;
  const working = session?.status === "working";
  const anotherRun = !live && working;

  useEffect(() => {
    if (live && !userPickedMode.current) {
      setMode("pty");
    }
  }, [live]);

  const refreshHistory = workspace.refreshHistory;
  const wasConnected = useRef(socket.connected);
  // Fallback polling when WebSocket disconnects, and backfill once it reconnects.
  useEffect(() => {
    if (!taskId) return;
    if (socket.connected) {
      if (!wasConnected.current) void refreshHistory();
      wasConnected.current = true;
      return;
    }
    wasConnected.current = false;
    const interval = setInterval(
      () => {
        void refreshHistory();
      },
      working ? 2_000 : 5_000
    );
    return () => clearInterval(interval);
  }, [taskId, socket.connected, working, refreshHistory]);

  const liveLines = useMemo(
    () => buildLiveLogLines(mergeRawLogEntries(workspace.logs, streamedEntries)),
    [workspace.logs, streamedEntries]
  );

  const selectMode = (next: "live" | "pty") => {
    userPickedMode.current = true;
    setMode(next);
  };

  const start = async () => {
    if (busy || !supported || !socket.connected) return;
    setBusy(true);
    setError(null);
    try {
      await api.terminal.start(taskId, {
        engine: engine as HarnessEngine,
        ...(model ? { model } : {}),
        ...(selectedEffort ? { effort: selectedEffort } : {}),
        ...(manualSkills
          ? { skills: manualSkills }
          : autoSkills
            ? { skillMode: "auto" as const }
            : {}),
        ...ref.current?.size(),
      });
      userPickedMode.current = true;
      setMode("pty");
      await Promise.all([state.refetch(), workspace.data.refetch()]);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rw-harness-terminal">
      <div className="rw-terminal-heading">
        <div>
          <strong>
            {engine === "opencode"
              ? "OpenCode"
              : engine === "claude-code"
                ? "Claude Code"
                : (engine ?? "Harness da sessão")}
          </strong>
          <small>{state.data?.cwd ?? "Workspace preparado ao iniciar"}</small>
        </div>
        <fieldset className="rw-terminal-mode-toggle" aria-label="Modo do terminal">
          <button
            type="button"
            className={mode === "live" ? "is-active" : ""}
            aria-pressed={mode === "live"}
            onClick={() => selectMode("live")}
          >
            {working && <span className="rw-status-dot working" />}
            Execução ao vivo
          </button>
          <button
            type="button"
            className={mode === "pty" ? "is-active" : ""}
            aria-pressed={mode === "pty"}
            onClick={() => selectMode("pty")}
          >
            {live && <span className="rw-status-dot working" />}
            Terminal interativo
          </button>
        </fieldset>
        {mode === "pty" && (
          <span className="rw-terminal-conn-status">
            <span className={`rw-status-dot ${live && socket.connected ? "working" : "waiting"}`} />
            <span>
              {!socket.connected
                ? "Reconectando…"
                : live
                  ? "Terminal conectado"
                  : "Terminal inativo"}
            </span>
          </span>
        )}
      </div>
      <ErrorNotice error={error || state.error} />
      {mode === "live" ? (
        <LiveSessionTerminal
          lines={liveLines}
          working={working}
          wsConnected={socket.connected}
          loading={workspace.historyLoading}
          projectName={workspace.project?.name}
          branch={session?.branch}
        />
      ) : live ? (
        <>
          <section className="rw-live-terminal" aria-label="Terminal do harness atual">
            <TaskTerminal
              ref={ref}
              taskId={taskId}
              connected={socket.connected}
              onWsSend={(message) => {
                if (socket.connected) socket.send(message);
              }}
            />
          </section>
          <TerminalKeys
            taskId={taskId}
            onSend={(message) => {
              if (socket.connected) socket.send(message);
            }}
          />
          <div className="rw-terminal-actions">
            <span>
              {state.data?.model ?? "Modelo padrão"}
              {state.data?.effort ? ` · effort ${state.data.effort}` : ""} · Fechar esta aba mantém
              o harness em execução.
            </span>
            <Button
              loading={busy}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api.terminal.stop(taskId);
                  await state.refetch();
                  await workspace.data.refetch();
                } catch (error) {
                  setError(error);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Parar harness
            </Button>
          </div>
        </>
      ) : (
        <div className="rw-terminal-start">
          <h2>
            {anotherRun ? "Esta sessão já está em execução" : "Continuar no harness da sessão"}
          </h2>
          <p>
            {anotherRun
              ? "A execução atual não possui terminal interativo. Aguarde o run terminar para retomar neste terminal."
              : "O terminal abre no workspace isolado desta sessão. Conversas existentes do harness são retomadas."}
          </p>
          {!supported && (
            <p role="alert">
              Este engine não possui um harness interativo compatível. OpenCode e Claude Code são
              suportados.
            </p>
          )}
          <ErrorNotice error={models.error} />
          <div className="rw-terminal-selectors">
            <div className="rw-terminal-field">
              <span>Modelo</span>
              <ModelPicker
                ariaLabel="Modelo do terminal"
                placement="down"
                wide
                value={model}
                disabled={busy || anotherRun || !supported}
                models={models.data ?? []}
                loading={models.isFetching}
                onRefresh={() => void models.refetch()}
                refreshing={models.isFetching && models.data !== undefined}
                defaultLabel="Padrão do harness"
                onChange={(next) => {
                  setModel(next);
                  setEffort("");
                }}
              />
            </div>
            <label>
              Effort
              <select
                aria-label="Effort do terminal"
                value={selectedEffort}
                disabled={busy || !selectedModel?.efforts.length || anotherRun}
                onChange={(event) => setEffort(event.target.value)}
              >
                <option value="">Padrão do modelo</option>
                {selectedModel?.efforts.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details
            className="rw-terminal-skill-picker"
            onToggle={(event) => setShowSkills(event.currentTarget.open)}
          >
            <summary>
              Skills desta sessão{" "}
              <span>
                {manualSkills
                  ? `${manualSkills.length} selecionadas`
                  : autoSkills || state.data?.skillMode !== "manual"
                    ? "Seleção automática"
                    : "Plano manual da sessão"}
              </span>
            </summary>
            <p className="rw-section-note">
              O harness inclui as skills ativas da biblioteca. Escolha as necessárias ou mantenha a
              seleção automática pelo objetivo.
            </p>
            <ErrorNotice error={skills.error} />
            {skills.isLoading && <p role="status">Carregando skills…</p>}
            <div className="rw-terminal-skill-options">
              {skills.data?.skills
                .filter((skill) => skill.name !== "vibe-code-orchestrator")
                .map((skill) => (
                  <label key={skill.filePath}>
                    <input
                      type="checkbox"
                      checked={(
                        manualSkills ??
                        (autoSkills ? [] : state.data?.skills) ??
                        []
                      ).includes(skill.name)}
                      onChange={(event) => {
                        const current =
                          manualSkills ?? (autoSkills ? [] : state.data?.skills) ?? [];
                        setManualSkills(
                          event.target.checked
                            ? [...current, skill.name]
                            : current.filter((name) => name !== skill.name)
                        );
                        setAutoSkills(false);
                      }}
                    />
                    <span>
                      <strong>{skill.name}</strong>
                      <small>{skill.description}</small>
                    </span>
                  </label>
                ))}
            </div>
            <button
              type="button"
              className="rw-text-button"
              onClick={() => {
                setManualSkills(undefined);
                setAutoSkills(true);
              }}
            >
              Usar seleção automática
            </button>
          </details>
          <Button
            variant="primary"
            loading={busy}
            disabled={
              busy ||
              !supported ||
              anotherRun ||
              !socket.connected ||
              !state.data ||
              models.isFetching
            }
            onClick={() => void start()}
          >
            {busy
              ? "Preparando harness…"
              : `Iniciar ${engine === "opencode" ? "OpenCode" : engine === "claude-code" ? "Claude Code" : "harness"}`}
          </Button>
          <p className="rw-section-note">
            Iniciar executa o agente real no servidor. Modelo e effort são aplicados ao iniciar ou
            retomar.
          </p>
        </div>
      )}
      {!!state.data?.applied.length && (
        <div className="rw-terminal-skills">
          <strong>Skills aplicadas</strong>
          <div className="rw-skill-chips">
            {state.data.applied.map((skill) => (
              <Badge key={skill.name} title={skill.reasons.join(", ")}>
                {skill.name} · {skill.source}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
