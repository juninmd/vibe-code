import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { Kbd } from "../../../ui/Kbd";
import { Spinner } from "../../../ui/Spinner";
import { AccessModeSelect } from "../ApprovalCard";
import { fitComposerHeight } from "../chatView";
import { caretAtEdge, stepHistory } from "../composerHistory";
import { Icon } from "../Icon";
import { ErrorNotice } from "../ManagementViews";
import { ModelPicker } from "../ModelPicker";
import { ArtifactsStrip, ConnectionNotice, DiffSummaryStrip } from "../WorkspaceViews";
import type { Workspace } from "../workspaceTypes";
import { MessageQueue } from "./MessageQueue";
import { MAX_MESSAGE_CHARS } from "./messageLimit";
import { enqueue, useMessageQueue } from "./messageQueue";
import { filterSlash, type SlashItem, slashQuery } from "./slashMenu";

const HARNESS_CATALOG = new Set(["opencode", "claude-code"]);

export function Composer({
  workspace,
  draft,
  history,
  onPromptSent,
  setDraft,
  onRepository,
  onContext,
  onTerminal,
  onChanges,
}: {
  workspace: Workspace;
  draft: string;
  history: string[];
  onPromptSent: (prompt: string) => void;
  setDraft: (text: string) => void;
  onRepository: () => void;
  onContext: () => void;
  onTerminal: () => void;
  onChanges?: () => void;
}) {
  const { selected, project } = workspace;
  const working = selected?.status === "working";
  // A conversational session can switch model for its next turn, like Claude Code.
  const canSwitchModel = !!selected?.conversational;
  const modelEngine = selected ? workspace.nextEngine || selected.engine : workspace.engine;
  const models = useQuery({
    queryKey: ["prototype-harness-models", modelEngine],
    queryFn: () => api.engines.harnessModels(modelEngine),
    // Only these harnesses publish a model catalog; others run with their default model.
    enabled: HARNESS_CATALOG.has(modelEngine) && (!selected || canSwitchModel),
    staleTime: 60_000,
    retry: false,
  });
  const composedModel = workspace.model
    ? workspace.effort
      ? `${workspace.model}#${workspace.effort}`
      : workspace.model
    : "";
  const projectDefault = project?.defaultModel ?? "";
  const isProjectDefault =
    !!projectDefault &&
    projectDefault === composedModel &&
    (project?.defaultEngine ?? workspace.engine) === workspace.engine;
  const efforts = models.data?.find((model) => model.id === workspace.model)?.efforts ?? [];
  const engineOptions = (workspace.engines.data ?? []).filter(
    (engine) =>
      engine.available &&
      (engine.supportsResume || engine.name === "opencode" || engine.name === "claude-code")
  );
  const selectedEngine = selected ? workspace.nextEngine || selected.engine : workspace.engine;
  const engineName = (name: string) =>
    workspace.engines.data?.find((engine) => engine.name === name)?.displayName ?? name;
  const [recall, setRecall] = useState<{ text: string; draft: string } | null>(null);
  const position = recall?.draft === draft ? history.indexOf(recall.text) : -1;
  const composedText = history[position] ?? draft;
  const slash = slashQuery(composedText);
  const skills = useQuery({
    queryKey: ["composer-skills", project?.id],
    queryFn: () => api.repos.skills(project?.id ?? ""),
    enabled: slash !== null && !!project,
    staleTime: 120_000,
    retry: false,
  });
  const slashItems: SlashItem[] = (skills.data?.skills ?? []).map((skill) => ({
    name: skill.name,
    description: skill.description ?? "",
  }));
  const slashMatches = slash === null ? [] : filterSlash(slashItems, slash);
  const [slashIndex, setSlashIndex] = useState(0);
  const pickSlash = (item: SlashItem) => {
    setRecall(null);
    setDraft(`/${item.name} `);
    field.current?.focus();
  };
  const { queue, update: updateQueue } = useMessageQueue(selected?.id);
  const sendingQueued = useRef(false);
  // Queued messages go out one at a time as soon as the agent is free.
  useEffect(() => {
    if (!queue.length || working || workspace.sending || sendingQueued.current) return;
    const [next] = queue;
    sendingQueued.current = true;
    void workspace.send(next.text).then((sent) => {
      if (sent) updateQueue((current) => current.filter((m) => m.id !== next.id));
      sendingQueued.current = false;
    });
  }, [queue, working, workspace.sending, workspace.send, updateQueue]);
  const tooLong = composedText.length > MAX_MESSAGE_CHARS;
  const send = async () => {
    if (tooLong) return;
    if (working && composedText.trim() && selected) {
      updateQueue((current) => enqueue(current, composedText, crypto.randomUUID()));
      onPromptSent(composedText);
      setRecall(null);
      if (position === -1) setDraft("");
      return;
    }
    if (!composedText.trim() || working || workspace.sending) return;
    if (await workspace.send(composedText)) {
      onPromptSent(composedText);
      setRecall(null);
      if (position === -1) setDraft("");
    }
  };
  const recallPrompt = (direction: "older" | "newer", field: HTMLTextAreaElement) => {
    if (!caretAtEdge(field.value, field.selectionStart, field.selectionEnd, direction))
      return false;
    const step = stepHistory(history, position, direction, draft);
    if (!step) return false;
    setRecall(step.position === -1 ? null : { text: step.text, draft });
    return true;
  };
  const field = useRef<HTMLTextAreaElement>(null);
  // Phone: harness/model/permission live behind one chip instead of a tall settings block.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const modelLabel = (selected ? workspace.nextModel : workspace.model) || "padrão";
  // Grows with the draft up to 40% of the viewport; CSS keeps the same cap on resize.
  const fitComposer = () => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    const max = Math.round(window.innerHeight * 0.4);
    el.style.height = `${fitComposerHeight(el.scrollHeight, max)}px`;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the draft also changes from recall and suggestions.
  useEffect(() => {
    fitComposer();
  }, [composedText]);
  return (
    <div className="rw-composer-dock">
      <div className="rw-composer-wrap">
        {selected && <DiffSummaryStrip workspace={workspace} onChanges={onChanges} />}
        {selected && <ArtifactsStrip taskId={selected.id} />}
        <ConnectionNotice connected={workspace.socketConnected} />
        <ErrorNotice
          error={
            workspace.sendError ||
            models.error ||
            workspace.branches.error ||
            workspace.engines.error
          }
        />
        {selected?.conversational && (
          <MessageQueue
            queue={queue}
            working={working}
            onChange={updateQueue}
            onEdit={(message) => {
              updateQueue((current) => current.filter((m) => m.id !== message.id));
              setDraft(message.text);
              field.current?.focus();
            }}
            onSendNow={() => void workspace.stop()}
          />
        )}
        {selected && !selected.conversational ? (
          <div className="rw-readonly-note">
            <Icon name="terminal" /> Continue a sessão no harness atual.
            <Button variant="primary" onClick={onTerminal}>
              Abrir terminal
            </Button>
          </div>
        ) : (
          <>
            <form
              className="rw-composer"
              aria-busy={working || workspace.sending}
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              {slashMatches.length > 0 && (
                <div className="rw-slash-menu" role="listbox" aria-label="Skills">
                  <div className="rw-slash-group">Skills</div>
                  {slashMatches.map((item, index) => (
                    <button
                      type="button"
                      key={item.name}
                      role="option"
                      aria-selected={index === Math.min(slashIndex, slashMatches.length - 1)}
                      className={
                        index === Math.min(slashIndex, slashMatches.length - 1) ? "is-hl" : ""
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickSlash(item)}
                    >
                      <span>/{item.name}</span>
                      <small>{item.description}</small>
                    </button>
                  ))}
                </div>
              )}
              <textarea
                ref={field}
                aria-label="Mensagem para o agente"
                aria-describedby="rw-composer-hint"
                aria-keyshortcuts="Enter"
                placeholder={
                  working
                    ? "O agente está trabalhando… Enter enfileira a mensagem"
                    : selected
                      ? "Continue a conversa ou descreva o próximo passo…"
                      : "Descreva o que você quer construir…"
                }
                rows={2}
                value={composedText}
                disabled={workspace.sending}
                title="Shift+Enter quebra a linha · ↑/↓ recupera prompts anteriores"
                onChange={(e) => {
                  setRecall(null);
                  setSlashIndex(0);
                  setDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (slashMatches.length > 0) {
                    const last = slashMatches.length - 1;
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      setSlashIndex((i) =>
                        e.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1
                      );
                      return;
                    }
                    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                      e.preventDefault();
                      pickSlash(slashMatches[Math.min(slashIndex, last)]);
                      return;
                    }
                  }
                  if (e.key === "Escape" && recall) {
                    // Leaves prompt recall and brings back what was being typed.
                    e.preventDefault();
                    setRecall(null);
                  } else if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  } else if (
                    (e.key === "ArrowUp" || e.key === "ArrowDown") &&
                    !e.altKey &&
                    !e.metaKey &&
                    !e.ctrlKey &&
                    !e.shiftKey &&
                    recallPrompt(e.key === "ArrowUp" ? "older" : "newer", e.currentTarget)
                  ) {
                    e.preventDefault();
                  }
                }}
              />
              {tooLong && (
                <p role="alert" className="rw-composer-limit">
                  Mensagem longa demais: {composedText.length.toLocaleString("pt-BR")} de{" "}
                  {MAX_MESSAGE_CHARS.toLocaleString("pt-BR")} caracteres.
                </p>
              )}
              <div className="rw-composer-tools">
                <button
                  type="button"
                  className="rw-icon-button"
                  title="Mostrar contexto da sessão"
                  aria-label="Mostrar contexto da sessão"
                  onClick={onContext}
                >
                  <Icon name="plus" />
                </button>
                <button
                  type="button"
                  className="rw-settings-chip"
                  aria-expanded={settingsOpen}
                  aria-controls="rw-composer-settings"
                  title="Harness, modelo e permissão"
                  onClick={() => setSettingsOpen((open) => !open)}
                >
                  <span>
                    {engineName(selectedEngine)} · {modelLabel.split("/").pop()}
                  </span>
                  <Icon name="chevron" size={10} />
                </button>
                <span className="rw-composer-hint" id="rw-composer-hint">
                  {working || workspace.sending ? (
                    <>
                      <Spinner size={11} />
                      {working ? "O agente está trabalhando" : "Enviando mensagem…"}
                    </>
                  ) : (
                    <>
                      <Kbd>Enter</Kbd> envia{" "}
                      <span className="rw-hint-shift">
                        <span aria-hidden="true">·</span> <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> nova
                        linha
                      </span>
                    </>
                  )}
                </span>
                {working ? (
                  <button
                    type="button"
                    className="rw-send is-stop"
                    onClick={workspace.stop}
                    disabled={workspace.sending}
                    title="Parar"
                    aria-label="Parar execução"
                  >
                    {workspace.sending ? <Spinner size={12} /> : <Icon name="stop" size={14} />}
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="rw-send"
                    disabled={
                      !composedText.trim() ||
                      tooLong ||
                      workspace.sending ||
                      !project ||
                      (!selected && !workspace.engines.data)
                    }
                    title={!selected ? "Criar sessão (Enter)" : "Enviar (Enter)"}
                    aria-label={!selected ? "Criar sessão" : "Enviar mensagem"}
                  >
                    {workspace.sending ? <Spinner size={13} /> : <Icon name="arrow" size={18} />}
                  </button>
                )}
              </div>
            </form>
            <div
              className={`rw-composer-settings ${settingsOpen ? "is-open" : ""}`}
              id="rw-composer-settings"
            >
              <div className="rw-composer-target">
                <button type="button" onClick={onRepository} className="rw-inline-button">
                  <Icon name="folder" size={14} />
                  <span>
                    {project?.owner}/{project?.name}
                  </span>
                  <Icon name="chevron" size={10} />
                </button>
                <span className="rw-branch">
                  <Icon name="branch" size={12} />
                  {selected ? (
                    selected.branch
                  ) : (
                    <>
                      <span className="rw-branch-label">Base</span>
                      <select
                        aria-label="Branch da nova sessão"
                        title="Branch inicial da sessão"
                        value={workspace.branch}
                        onChange={(e) => workspace.setBranch(e.target.value)}
                      >
                        <option value={project?.branch ?? "main"}>
                          {project?.branch ?? "main"}
                        </option>
                        {(workspace.branches.data ?? [])
                          .filter((branch) => branch !== project?.branch)
                          .map((branch) => (
                            <option key={branch} value={branch}>
                              {branch}
                            </option>
                          ))}
                      </select>
                    </>
                  )}
                </span>
                {!selected && workspace.repoProjects.length > 0 && (
                  <span className="rw-branch">
                    <Icon name="folder" size={12} />
                    <select
                      aria-label="Projeto da nova sessão"
                      title="Projeto da nova sessão"
                      value={workspace.activeProject?.id ?? ""}
                      onChange={(event) => workspace.setActiveProjectId(event.target.value)}
                    >
                      {workspace.repoProjects.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </span>
                )}
                {!selected && (
                  <span className="rw-branch">
                    <span className="rw-branch-label">PR →</span>
                    <select
                      aria-label="Branch alvo do PR"
                      title="Branch em que o PR será aberto"
                      value={workspace.prTargetBranch}
                      onChange={(event) => workspace.setPrTargetBranch(event.target.value)}
                    >
                      {(workspace.branches.data ?? []).map((branch) => (
                        <option key={branch} value={branch}>
                          {branch}
                        </option>
                      ))}
                      {!workspace.branches.data?.includes(workspace.prTargetBranch) && (
                        <option value={workspace.prTargetBranch}>{workspace.prTargetBranch}</option>
                      )}
                    </select>
                  </span>
                )}
              </div>
              <div className="rw-composer-model">
                <select
                  aria-label="Engine da sessão"
                  value={selectedEngine}
                  title={selected ? "Engine do próximo turno" : "Engine da nova sessão"}
                  disabled={!!selected && !canSwitchModel}
                  onChange={(e) => {
                    if (selected) {
                      // Handoff: the next turn opens a new session of this engine with the transcript.
                      workspace.setNextEngine(
                        e.target.value === selected.engine ? "" : e.target.value
                      );
                      workspace.setNextModel("");
                      return;
                    }
                    workspace.setEngine(e.target.value);
                    workspace.setModel("");
                    workspace.setEffort("");
                  }}
                >
                  {!engineOptions.some((engine) => engine.name === selectedEngine) && (
                    <option value={selectedEngine}>{engineName(selectedEngine)}</option>
                  )}
                  {(selected
                    ? engineOptions.filter((engine) => engine.supportsResume)
                    : engineOptions
                  ).map((engine) => (
                    <option value={engine.name} key={engine.name}>
                      {engine.displayName}
                    </option>
                  ))}
                </select>
                <ModelPicker
                  ariaLabel="Modelo da sessão"
                  title={selected ? "Modelo do próximo turno" : "Modelo da nova sessão"}
                  align="end"
                  value={selected ? workspace.nextModel : workspace.model}
                  disabled={!!selected && !canSwitchModel}
                  models={(models.data ?? []).filter(
                    (model) => !selected || workspace.nextEngine || model.id !== selected.model
                  )}
                  loading={models.isFetching}
                  onRefresh={() => void models.refetch()}
                  refreshing={models.isFetching && models.data !== undefined}
                  unavailableSuffix={models.isFetching ? "" : " (indisponível agora)"}
                  defaultLabel={
                    selected
                      ? workspace.nextEngine
                        ? "Modelo padrão"
                        : selected.model
                      : projectDefault && !workspace.model
                        ? `Padrão do projeto (${projectDefault})`
                        : "Modelo padrão"
                  }
                  onChange={(next) => {
                    if (selected) {
                      workspace.setNextModel(next);
                      return;
                    }
                    workspace.setModel(next);
                    workspace.setEffort("");
                  }}
                />
                {selectedEngine === "opencode" && (!selected || selected.conversational) && (
                  <AccessModeSelect
                    supervised={selected ? !!selected.supervised : workspace.supervised}
                    onChange={(on) =>
                      selected
                        ? void workspace.setSessionSupervised(on)
                        : workspace.setSupervised(on)
                    }
                  />
                )}
                <select
                  aria-label="Effort do modelo"
                  value={selected?.effort ?? workspace.effort}
                  disabled={!!selected || !efforts.length}
                  onChange={(event) => workspace.setEffort(event.target.value)}
                >
                  <option value="">Effort padrão</option>
                  {efforts.map((effort) => (
                    <option value={effort} key={effort}>
                      {effort}
                    </option>
                  ))}
                </select>
                {!selected && project && (
                  <button
                    type="button"
                    className={`rw-default-toggle ${isProjectDefault ? "is-default" : ""}`}
                    disabled={workspace.savingDefault || (!workspace.model && !projectDefault)}
                    aria-pressed={isProjectDefault}
                    title={
                      isProjectDefault
                        ? "Remover o padrão deste projeto"
                        : "Usar este harness e modelo em novas sessões deste projeto"
                    }
                    onClick={() => void workspace.saveProjectDefault(isProjectDefault)}
                  >
                    <Icon name={isProjectDefault ? "check" : "plus"} size={11} />
                    {isProjectDefault ? "Padrão do projeto" : "Definir padrão"}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        <p className="rw-composer-caption">
          {selected
            ? selected.conversational
              ? workspace.nextEngine
                ? `${engineName(workspace.nextEngine)} assume no próximo turno, com a conversa até aqui e o mesmo workspace.`
                : workspace.nextModel
                  ? `Próximo turno com ${workspace.nextModel}, na mesma conversa e workspace.`
                  : "Sua mensagem continua a mesma conversa e o mesmo workspace."
              : "O terminal mantém o contexto e a conversa do harness."
            : (workspace.engines.data?.find((engine) => engine.name === workspace.engine)
                  ?.supportsResume ?? workspace.engine === "opencode")
              ? "Enviar inicia o agente no workspace isolado."
              : "Crie a sessão e abra o terminal para iniciar este harness."}
        </p>
      </div>
    </div>
  );
}
