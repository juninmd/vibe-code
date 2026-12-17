// Inspired by T3 Code ChatComposer, ComposerControlsBar, ComposerStashMenu, and QueuedRunsControl
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { Kbd } from "../../../ui/Kbd";
import { Spinner } from "../../../ui/Spinner";
import { AccessModeSelect } from "../ApprovalCard";
import { ContextMeter } from "../ContextMeter";
import { fitComposerHeight } from "../chatView";
import { caretAtEdge, stepHistory } from "../composerHistory";
import { Icon } from "../Icon";
import { ModelPicker } from "../ModelPicker";
import { ErrorNotice } from "../settings/feedback";
import { useSessionDiff } from "../useSessionDiff";
import { ArtifactsStrip, ConnectionNotice, DiffSummaryStrip } from "../WorkspaceViews";
import type { Workspace } from "../workspaceTypes";
import { ComposerTriggerMenu } from "./ComposerTriggerMenu";
import {
  applyTriggerReplacement,
  detectComposerTrigger,
  filterTriggerOptions,
  type TriggerOption,
  useComposerTriggerState,
} from "./composerTrigger";
import { MessageQueue } from "./MessageQueue";
import { MAX_MESSAGE_CHARS } from "./messageLimit";
import { enqueue, useMessageQueue } from "./messageQueueState";
import { chipModelLabel, modelLabelFor } from "./modelLabel";
import { PromptStashControls, PromptStashDrawer } from "./PromptStash";
import { usePasteToFocus } from "./pasteToFocus";
import { type StashedPrompt, usePromptStash } from "./promptStashStore";
import { ImageStrip, useImageAttachments } from "./useImageAttachments";
import "./composer-polish.css";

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
  const activeModelId = selected ? workspace.nextModel || selected.model : workspace.model;
  const efforts = models.data?.find((model) => model.id === activeModelId)?.efforts ?? [];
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
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const images = useImageAttachments(selected?.conversational ? selected.id : undefined);

  // Caret-aware `/` (skills) and `@` (diff files + prompt templates) trigger state.
  const triggerState = useComposerTriggerState();
  const activeTrigger = triggerState.trigger;
  const [triggerIndex, setTriggerIndex] = useState(0);

  const skills = useQuery({
    queryKey: ["composer-skills", project?.id],
    queryFn: () => api.repos.skills(project?.id ?? ""),
    enabled: activeTrigger?.kind === "slash" && !!project,
    staleTime: 120_000,
    retry: false,
  });
  const diff = useSessionDiff(workspace);
  const promptTemplates = useQuery({
    queryKey: ["composer-prompt-templates"],
    queryFn: () => api.prompts.list(),
    enabled: activeTrigger?.kind === "mention",
    staleTime: 120_000,
    retry: false,
  });

  const triggerOptions = useMemo<TriggerOption[]>(() => {
    if (!activeTrigger) return [];
    if (activeTrigger.kind === "slash") {
      return (skills.data?.skills ?? []).map((skill) => ({
        id: `skill:${skill.name}`,
        kind: "skill" as const,
        label: `/${skill.name}`,
        insertText: `/${skill.name} `,
        description: skill.description ?? "",
      }));
    }
    const files: TriggerOption[] = (diff.data?.files ?? []).map((file) => ({
      id: `file:${file.path}`,
      kind: "file" as const,
      label: file.path,
      insertText: `@${file.path} `,
      description: `+${file.additions} -${file.deletions}`,
      meta: "arquivo",
    }));
    const prompts: TriggerOption[] = (promptTemplates.data ?? []).map((template) => ({
      id: `prompt:${template.id}`,
      kind: "prompt" as const,
      label: template.title,
      insertText: `${template.content.trim()} `,
      description: template.description ?? template.content.slice(0, 72),
      meta: "template",
    }));
    return [...files, ...prompts];
  }, [activeTrigger, skills.data?.skills, diff.data?.files, promptTemplates.data]);

  const triggerMatches = useMemo(
    () => (activeTrigger ? filterTriggerOptions(triggerOptions, activeTrigger.query) : []),
    [activeTrigger, triggerOptions]
  );

  const pickTriggerOption = (item: TriggerOption) => {
    if (!activeTrigger) return;
    const { text, cursor } = applyTriggerReplacement(composedText, activeTrigger, item.insertText);
    setRecall(null);
    setDraft(text);
    triggerState.reset();
    window.requestAnimationFrame(() => {
      const el = field.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange?.(cursor, cursor);
    });
  };

  // Prompt stash (Alt+S and command-palette custom events).
  const promptStash = usePromptStash();
  const [stashOpen, setStashOpen] = useState(false);

  const stashCurrentDraft = useCallback(() => {
    if (!composedText.trim()) return;
    if (promptStash.stash(composedText, selected?.id)) {
      setRecall(null);
      // While a history entry is shown the typed draft is not what was stashed: keep it.
      if (position === -1) setDraft("");
      triggerState.reset();
      field.current?.focus();
    }
  }, [composedText, position, promptStash, selected?.id, setDraft, triggerState]);

  const restoreStashed = useCallback(
    (entry: StashedPrompt) => {
      const restored = promptStash.restore(entry.id, composedText, selected?.id);
      if (restored === null) return;
      setRecall(null);
      setDraft(restored);
      setStashOpen(false);
      triggerState.reset();
      window.requestAnimationFrame(() => field.current?.focus());
    },
    [composedText, promptStash, selected?.id, setDraft, triggerState]
  );

  useEffect(() => {
    const onStash = () => stashCurrentDraft();
    const onToggle = () => setStashOpen((open) => !open);
    window.addEventListener("rw:composer-stash", onStash);
    window.addEventListener("rw:composer-stash-toggle", onToggle);
    return () => {
      window.removeEventListener("rw:composer-stash", onStash);
      window.removeEventListener("rw:composer-stash-toggle", onToggle);
    };
  }, [stashCurrentDraft]);

  // Queued messages + non-destructive edit state.
  const { queue, update: updateQueue } = useMessageQueue(selected?.id);
  const [editingQueue, setEditingQueue] = useState<{ id: string; previousDraft: string } | null>(
    null
  );
  const sendingQueued = useRef(false);

  // Clear edit state if the edited card disappeared (e.g. removed or switched session).
  useEffect(() => {
    if (editingQueue && !queue.some((item) => item.id === editingQueue.id)) {
      setEditingQueue(null);
    }
  }, [editingQueue, queue]);

  const cancelQueueEdit = useCallback(() => {
    if (!editingQueue) return;
    setDraft(editingQueue.previousDraft);
    setEditingQueue(null);
    setRecall(null);
    window.requestAnimationFrame(() => field.current?.focus());
  }, [editingQueue, setDraft]);

  // Queued messages go out one at a time as soon as the agent is free (skipping any card being edited).
  // A card the server refused stays queued but is not retried in a loop; a new turn or queue change retries.
  const [refusedId, setRefusedId] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the queue length and turn state are the reset triggers.
  useEffect(() => setRefusedId(null), [working, queue.length]);
  useEffect(() => {
    if (!queue.length || working || workspace.sending || sendingQueued.current) return;
    const next = queue.find((item) => item.id !== editingQueue?.id && item.id !== refusedId);
    if (!next) return;
    sendingQueued.current = true;
    void workspace.send(next.text).then((sent) => {
      if (sent) updateQueue((current) => current.filter((m) => m.id !== next.id));
      else setRefusedId(next.id);
      sendingQueued.current = false;
    });
  }, [queue, editingQueue?.id, refusedId, working, workspace.sending, workspace.send, updateQueue]);

  const tooLong = composedText.length > MAX_MESSAGE_CHARS;
  const editQueued = (message: { id: string; text: string }) => {
    setEditingQueue((current) => ({
      id: message.id,
      previousDraft: current ? current.previousDraft : draft,
    }));
    setRecall(null);
    setDraft(message.text);
    field.current?.focus();
  };
  const send = async () => {
    if (tooLong) return;
    if (editingQueue) {
      const clean = composedText.trim();
      updateQueue((current) =>
        clean
          ? current.map((item) => (item.id === editingQueue.id ? { ...item, text: clean } : item))
          : current.filter((item) => item.id !== editingQueue.id)
      );
      setDraft(editingQueue.previousDraft);
      setEditingQueue(null);
      setRecall(null);
      triggerState.reset();
      return;
    }
    if (working && composedText.trim() && selected) {
      updateQueue((current) =>
        enqueue(current, images.withReferences(composedText), crypto.randomUUID())
      );
      images.clear();
      onPromptSent(composedText);
      setRecall(null);
      triggerState.reset();
      if (position === -1) setDraft("");
      return;
    }
    if (!composedText.trim() || working || workspace.sending || images.busy) return;
    if (await workspace.send(images.withReferences(composedText))) {
      images.clear();
      onPromptSent(composedText);
      setRecall(null);
      triggerState.reset();
      if (position === -1) setDraft("");
    }
  };
  const recallPrompt = (direction: "older" | "newer", textarea: HTMLTextAreaElement) => {
    if (!caretAtEdge(textarea.value, textarea.selectionStart, textarea.selectionEnd, direction))
      return false;
    const step = stepHistory(history, position, direction, draft);
    if (!step) return false;
    setRecall(step.position === -1 ? null : { text: step.text, draft });
    return true;
  };
  // Phone: harness/model/permission live behind one chip instead of a tall settings block.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const modelLabel = modelLabelFor({
    sessionModel: selected ? selected.model : undefined,
    nextModel: workspace.nextModel,
    draftModel: workspace.model,
  });
  // The engine name lives in the panel's select; the chip names it only when it is not the default.
  const chipModel = chipModelLabel(modelLabel);
  const chipLabel =
    selectedEngine === "opencode" ? chipModel : `${engineName(selectedEngine)} · ${chipModel}`;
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

  usePasteToFocus(
    field,
    useCallback((text: string) => setDraft(`${draft}${text}`), [draft, setDraft])
  );

  const syncCaret = (el: HTMLTextAreaElement) => {
    triggerState.followCaret(detectComposerTrigger(el.value, el.selectionStart ?? el.value.length));
  };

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
            editingId={editingQueue?.id ?? null}
            onCancelEdit={cancelQueueEdit}
            onChange={updateQueue}
            onEdit={editQueued}
            onSendNow={() => void workspace.stop()}
          />
        )}
        {stashOpen && (
          <PromptStashDrawer
            entries={promptStash.entries}
            onRestore={restoreStashed}
            onDelete={(entry) => promptStash.remove(entry.id)}
            onClose={() => setStashOpen(false)}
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
              {activeTrigger && (
                <ComposerTriggerMenu
                  kind={activeTrigger.kind}
                  query={activeTrigger.query}
                  items={triggerMatches}
                  activeIndex={triggerIndex}
                  loading={
                    activeTrigger.kind === "slash"
                      ? skills.isFetching
                      : promptTemplates.isFetching || diff.isFetching
                  }
                  onHighlight={setTriggerIndex}
                  onSelect={pickTriggerOption}
                  onDismiss={triggerState.dismiss}
                />
              )}
              {editingQueue && (
                <div className="rw-composer-editing-bar" role="status">
                  <span>Editando mensagem da fila · Enter salva</span>
                  <button type="button" onClick={cancelQueueEdit}>
                    Cancelar
                  </button>
                </div>
              )}
              <ImageStrip attachments={images} />
              <textarea
                ref={field}
                aria-label="Mensagem para o agente"
                aria-describedby="rw-composer-hint"
                aria-keyshortcuts="Enter"
                placeholder={
                  editingQueue
                    ? "Edite a mensagem da fila… Enter salva · Esc cancela"
                    : working
                      ? "O agente está trabalhando… Enter enfileira a mensagem"
                      : selected
                        ? "Continue a conversa, digite / para skills ou @ para arquivos…"
                        : "Descreva o que você quer construir…"
                }
                rows={2}
                value={composedText}
                disabled={workspace.sending}
                title="Shift+Enter quebra a linha · ↑/↓ recupera prompts · Alt+S guarda no stash"
                onChange={(e) => {
                  setRecall(null);
                  setTriggerIndex(0);
                  setDraft(e.target.value);
                  triggerState.syncAfterEdit(
                    detectComposerTrigger(
                      e.target.value,
                      e.target.selectionStart ?? e.target.value.length
                    )
                  );
                }}
                onPaste={(e) => {
                  const files = [...e.clipboardData.files].filter((f) =>
                    f.type.startsWith("image/")
                  );
                  if (!files.length || !images.enabled) return;
                  e.preventDefault();
                  void images.add(files);
                }}
                onDragOver={(e) =>
                  images.enabled && e.dataTransfer.types.includes("Files") && e.preventDefault()
                }
                onDrop={(e) => {
                  if (!images.enabled || !e.dataTransfer.files.length) return;
                  e.preventDefault();
                  void images.add([...e.dataTransfer.files]);
                }}
                onClick={(e) => syncCaret(e.currentTarget)}
                onKeyUp={(e) => {
                  if (
                    e.key === "ArrowLeft" ||
                    e.key === "ArrowRight" ||
                    e.key === "Home" ||
                    e.key === "End"
                  ) {
                    syncCaret(e.currentTarget);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (
                    e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey &&
                    e.key.toLowerCase() === "s"
                  ) {
                    e.preventDefault();
                    if (composedText.trim()) stashCurrentDraft();
                    else setStashOpen((open) => !open);
                    return;
                  }
                  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowUp") {
                    // Same chord as T3 Code: pull the newest queued message back to edit it.
                    if (!editingQueue && queue.length) {
                      e.preventDefault();
                      editQueued(queue[queue.length - 1]);
                      return;
                    }
                  }
                  if (
                    e.key === "Enter" &&
                    e.shiftKey &&
                    (e.metaKey || e.ctrlKey) &&
                    working &&
                    !editingQueue &&
                    queue.length
                  ) {
                    // Interrupts the turn so the first queued message goes out now.
                    e.preventDefault();
                    void workspace.stop();
                    return;
                  }
                  if (activeTrigger) {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      triggerState.dismiss();
                      return;
                    }
                    if (triggerMatches.length > 0) {
                      const last = triggerMatches.length - 1;
                      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        setTriggerIndex((i) =>
                          e.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1
                        );
                        return;
                      }
                      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                        e.preventDefault();
                        pickTriggerOption(triggerMatches[Math.min(triggerIndex, last)]);
                        return;
                      }
                    }
                  }
                  if (e.key === "Escape" && editingQueue) {
                    e.preventDefault();
                    cancelQueueEdit();
                  } else if (e.key === "Escape" && recall) {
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
                  Mensagem longa demais: {composedText.length.toLocaleString("en-US")} de{" "}
                  {MAX_MESSAGE_CHARS.toLocaleString("en-US")} caracteres.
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
                {images.enabled && (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      multiple
                      hidden
                      onChange={(e) => {
                        void images.add([...(e.target.files ?? [])]);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className="rw-attach-button"
                      aria-label="Anexar imagem"
                      title="Anexar imagem (ou cole / arraste na caixa de texto)"
                      onClick={() => fileInput.current?.click()}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  </>
                )}
                <PromptStashControls
                  count={promptStash.entries.length}
                  open={stashOpen}
                  canStash={Boolean(composedText.trim())}
                  onStash={stashCurrentDraft}
                  onToggle={() => setStashOpen((open) => !open)}
                />
                <button
                  type="button"
                  className="rw-settings-chip"
                  aria-expanded={settingsOpen}
                  aria-controls="rw-composer-settings"
                  title="Harness, modelo e permissão"
                  onClick={() => setSettingsOpen((open) => !open)}
                >
                  <span>{chipLabel}</span>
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
                      <Kbd>Enter</Kbd> {editingQueue ? "salva" : "envia"}{" "}
                      <span className="rw-hint-shift">
                        <span aria-hidden="true">·</span> <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> nova
                        linha
                      </span>
                    </>
                  )}
                </span>
                {selected && workspace.usage && <ContextMeter usage={workspace.usage} compact />}
                {working && !editingQueue ? (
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
                      (!editingQueue && !composedText.trim()) ||
                      tooLong ||
                      workspace.sending ||
                      !project ||
                      (!selected && !workspace.engines.data)
                    }
                    title={
                      editingQueue
                        ? "Salvar edição na fila (Enter)"
                        : !selected
                          ? "Criar sessão (Enter)"
                          : "Enviar (Enter)"
                    }
                    aria-label={
                      editingQueue
                        ? "Salvar edição na fila"
                        : !selected
                          ? "Criar sessão"
                          : "Enviar mensagem"
                    }
                  >
                    {workspace.sending ? (
                      <Spinner size={13} />
                    ) : editingQueue ? (
                      <Icon name="check" size={16} />
                    ) : (
                      <Icon name="arrow" size={18} />
                    )}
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
                  effort={selected?.effort ?? workspace.effort}
                  efforts={efforts}
                  onEffortChange={selected ? undefined : workspace.setEffort}
                  effortDisabled={!!selected}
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
                    supervised={
                      selected
                        ? !!selected.supervised
                        : (workspace.draftSupervised ?? workspace.supervised)
                    }
                    onChange={(on) =>
                      selected
                        ? void workspace.setSessionSupervised(on)
                        : workspace.setDraftSupervised(on)
                    }
                  />
                )}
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
              <div
                className="rw-composer-branches"
                title="Branch base da sessão e branch alvo do PR"
              >
                <span className="rw-branch">
                  <Icon name="branch" size={12} />
                  {selected ? (
                    selected.branch
                  ) : (
                    <>
                      <span className="rw-branch-label" aria-hidden="true">
                        de
                      </span>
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
                {!selected && (
                  <span className="rw-branch">
                    <span className="rw-branch-label" aria-hidden="true">
                      →
                    </span>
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
