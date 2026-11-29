import { useQuery } from "@tanstack/react-query";
import type { TaskArtifact } from "@vibe-code/shared";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, getApiKey } from "../../api/client";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Kbd } from "../../ui/Kbd";
import { Skeleton } from "../../ui/Skeleton";
import { Spinner } from "../../ui/Spinner";
import { AccessModeSelect, ApprovalList } from "./ApprovalCard";
import { ChatMarkdown } from "./ChatMarkdown";
import { CopyButton } from "./CopyButton";
import {
  absoluteTime,
  fitComposerHeight,
  groupTurns,
  hasNewContent,
  isAtBottom,
  relativeTime,
} from "./chatView";
import { caretAtEdge, stepHistory } from "./composerHistory";
import { resolvePublishAction } from "./gitActions";
import { Icon } from "./Icon";
import { ErrorNotice } from "./ManagementViews";
import { McpAuthNotice } from "./McpConnections";
import { ModelPicker } from "./ModelPicker";
import { type Change, STATUS } from "./model";
import { GROUP_LABELS, type GroupBy, groupSessions } from "./surfaces/grouping";
import type { useRemoteWorkspace } from "./useRemoteWorkspace";
import { WorkLog } from "./WorkLog";

export type Workspace = ReturnType<typeof useRemoteWorkspace>;

/** Branch diff summary; one query shared by the Changes tab and the publish button. */
const HARNESS_CATALOG = new Set(["opencode", "claude-code"]);

/** Two-step: undoing turns restores files, so the first click only asks. */
function RewindButton({ onRewind }: { onRewind: () => Promise<void> }) {
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (state === "idle")
    return (
      <button
        type="button"
        className="rw-rewind"
        title="Desfazer este turno e os seguintes, voltando os arquivos a como estavam antes dele"
        onClick={() => setState("confirm")}
      >
        <Icon name="undo" size={11} /> Voltar até aqui
      </button>
    );
  return (
    <fieldset className="rw-rewind-confirm" aria-label="Confirmar volta">
      <span>Desfaz este turno e os seguintes, inclusive os arquivos.</span>
      <button
        type="button"
        className="is-danger"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          await onRewind();
          setState("idle");
        }}
      >
        {state === "busy" ? "Voltando…" : "Voltar"}
      </button>
      <button type="button" disabled={state === "busy"} onClick={() => setState("idle")}>
        Cancelar
      </button>
    </fieldset>
  );
}

function useSessionDiff(workspace: Workspace) {
  return useQuery({
    queryKey: ["unified-prototype", "diff", workspace.selected?.id],
    queryFn: () => api.tasks.diff(workspace.selected?.id ?? ""),
    enabled:
      workspace.server &&
      !!workspace.selected?.conversational &&
      workspace.selected.reviewAvailable !== false &&
      !!workspace.selected?.branch &&
      workspace.selected.branch !== "—",
    retry: false,
    refetchInterval: workspace.server ? 5_000 : false,
  });
}

function ElapsedTimer({ active }: { active: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) {
      setSeconds(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [active]);
  if (!active) return null;
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, "0");
  return <span className="rw-thinking-timer">{`${mins}:${secs}`}</span>;
}

/** T3 Code–style compact diff summary card right above the composer. */
function DiffSummaryStrip({
  workspace,
  onChanges,
}: {
  workspace: Workspace;
  onChanges?: () => void;
}) {
  const diff = useSessionDiff(workspace);
  const files = diff.data?.files ?? [];
  if (!workspace.server || !workspace.selected?.conversational || files.length === 0) return null;
  const additions = diff.data?.totalAdditions ?? 0;
  const deletions = diff.data?.totalDeletions ?? 0;
  return (
    <button
      type="button"
      className="rw-diff-strip"
      onClick={onChanges}
      title="Abrir aba Alterações para revisar o diff completo"
    >
      <Icon name="code" size={13} />
      <span className="rw-diff-strip-count">
        {files.length} {files.length === 1 ? "arquivo alterado" : "arquivos alterados"}
      </span>
      <span className="rw-diff-strip-stats">
        <span className="is-add">+{additions}</span>
        <span className="is-del">-{deletions}</span>
      </span>
      <span className="rw-diff-strip-cta">
        Revisar <Icon name="chevron" size={11} />
      </span>
    </button>
  );
}

export function Conversation({
  workspace,
  onSuggest,
  onOpenSettings,
  onCompose,
}: {
  workspace: Workspace;
  onSuggest: (text: string) => void;
  onOpenSettings?: (section: string) => void;
  /** Focuses the composer from the empty transcript. */
  onCompose?: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const previousCount = useRef(0);
  const [behind, setBehind] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const { selected, messages, server } = workspace;
  const engineLabel = (name: string) =>
    workspace.engines.data?.find((engine) => engine.name === name)?.displayName ??
    (name === "opencode" ? "OpenCode" : name);
  const count = messages.length;
  const working = selected?.status === "working";
  const turns = groupTurns(messages);
  const latest = messages[count - 1];
  // Streaming appends to the same message, so the log count alone would not re-anchor.
  const streamed = latest?.text.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different session resets scroll following.
  useEffect(() => {
    atBottom.current = true;
    previousCount.current = 0;
    setBehind(false);
    setUnseen(false);
  }, [selected?.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the transcript when a turn, a status or the streamed text changes.
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    // Sending a prompt always lands on it, even if the reader had scrolled up.
    const sent = latest?.role === "user";
    if (!atBottom.current && !sent) return;
    atBottom.current = true;
    setBehind(false);
    setUnseen(false);
    el.scrollTop = el.scrollHeight;
  }, [count, working, streamed]);
  // A viewport change (rotation, window resize) must not strand the reader when they were following.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-observe when another session mounts.
  useEffect(() => {
    const el = scroll.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const keepFollowing = () => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(keepFollowing);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [selected?.id]);
  useEffect(() => {
    // `0` marks the first render of a session, so switching never counts as new content.
    if (previousCount.current > 0 && hasNewContent(behind, previousCount.current, count))
      setUnseen(true);
    previousCount.current = count;
  }, [count, behind]);
  const jumpToLatest = () => {
    const el = scroll.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    atBottom.current = true;
    setBehind(false);
    setUnseen(false);
  };
  return (
    <div className="rw-conversation-shell">
      <section
        className="rw-conversation"
        ref={scroll}
        aria-label="Conversa"
        onScroll={(e) => {
          const next = isAtBottom(e.currentTarget);
          atBottom.current = next;
          setBehind(!next);
          if (next) setUnseen(false);
        }}
      >
        {!selected ? (
          <div className="rw-welcome">
            <span className="rw-welcome-symbol" aria-hidden="true">
              <Icon name="code" size={30} />
            </span>
            <p className="rw-eyebrow">
              {server && workspace.project ? (
                <>
                  NOVA SESSÃO EM <strong>{workspace.project.name.toUpperCase()}</strong> ·{" "}
                  {workspace.branch}
                </>
              ) : (
                "UM ESPAÇO PARA SUAS IDEIAS"
              )}
            </p>
            <h1>O que vamos construir?</h1>
            {server && onOpenSettings && (
              <McpAuthNotice
                onOpen={() => onOpenSettings("mcp")}
                providers={workspace.data.data?.repos.map((repo) => repo.provider)}
              />
            )}
            <p>
              {server
                ? "Descreva a tarefa. O agente trabalha num workspace isolado, você acompanha a conversa e abre o PR quando quiser."
                : "Do primeiro prompt à revisão do código.\nTudo na mesma sessão, de onde você estiver."}
            </p>
            {(!server || workspace.project) && (
              <div className="rw-suggestions">
                <button
                  type="button"
                  onClick={() =>
                    onSuggest(
                      "Me ajude a entender a estrutura deste projeto e sugerir o próximo passo."
                    )
                  }
                >
                  <Icon name="folder" /> Explorar este projeto <Icon name="chevron" size={13} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSuggest(
                      "Quero implementar uma nova funcionalidade. Vamos começar pelo escopo e pelos critérios de aceite."
                    )
                  }
                >
                  <Icon name="plus" /> Começar uma mudança <Icon name="chevron" size={13} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSuggest(
                      "Encontre a causa deste bug, escreva um teste que reproduza e corrija: "
                    )
                  }
                >
                  <Icon name="activity" /> Corrigir um bug <Icon name="chevron" size={13} />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="rw-transcript">
            <div className="rw-session-intro">
              <span className="rw-agent-mark" aria-hidden="true">
                o<span>_</span>
              </span>
              <div>
                <h1>{selected.title}</h1>
                <p>
                  <span className="rw-intro-state">
                    <span className={`rw-status-dot ${selected.status}`} />
                    {STATUS[selected.status]}
                  </span>
                  <span>·</span>
                  {engineLabel(selected.engine)}
                  {selected.model && selected.model !== "Modelo padrão" && (
                    <>
                      <span>·</span>
                      <span className="rw-session-chip">{selected.model}</span>
                    </>
                  )}
                  {selected.branch && selected.branch !== "—" && (
                    <>
                      <span>·</span>
                      <span className="rw-session-chip" title={selected.branch}>
                        <Icon name="branch" size={11} />
                        {selected.branch}
                      </span>
                    </>
                  )}
                  {selected.prUrl && (
                    <>
                      <span>·</span>
                      <a
                        className="rw-session-chip is-pr"
                        href={selected.prUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        PR aberto ↗
                      </a>
                    </>
                  )}
                </p>
              </div>
            </div>
            {workspace.historyLoading && <Skeleton label="Carregando a conversa." rows={3} />}
            {workspace.historyError && (
              <div role="alert" className="rw-alert">
                Não foi possível carregar os logs.{" "}
                <button type="button" onClick={() => void workspace.refreshHistory()}>
                  Atualizar dados
                </button>
              </div>
            )}
            {!count && !workspace.historyLoading && !workspace.historyError && (
              <div className="rw-thread-empty">
                <Icon name="chat" size={20} />
                <p>Nenhuma mensagem nesta sessão ainda.</p>
                {onCompose && (
                  <button type="button" onClick={onCompose}>
                    <Icon name="plus" size={12} /> Escrever a primeira mensagem
                  </button>
                )}
              </div>
            )}
            {turns.map((turn) => {
              const first = turn.messages[0];
              if (turn.role === "handoff" && first.handoff)
                return (
                  <p key={turn.key} className="rw-handoff" role="note">
                    <Icon name="branch" size={12} /> {engineLabel(first.handoff.to)} assumiu a
                    conversa de {engineLabel(first.handoff.from)}, com o histórico até aqui
                  </p>
                );
              const at = first.at;
              if (turn.role === "user")
                return (
                  <article
                    key={turn.key}
                    className="rw-message rw-message-user"
                    aria-label="Mensagem do usuário"
                  >
                    <ChatMarkdown text={first.text} />
                    <div className="rw-message-meta">
                      {at && (
                        <time dateTime={at} title={absoluteTime(at)}>
                          {relativeTime(at)}
                        </time>
                      )}
                      <CopyButton text={first.text} label="Copiar mensagem" hideLabel />
                    </div>
                    {first.runId && server && selected.conversational && !working && (
                      <RewindButton
                        onRewind={async () => {
                          const text = await workspace.rewind(first.runId ?? "");
                          if (text !== null) onSuggest(text);
                        }}
                      />
                    )}
                  </article>
                );
              const lastText = [...turn.messages].reverse().find((message) => message.text);
              const liveTurn = working && turn === turns[turns.length - 1];
              const prose = turn.messages
                .map((message) => message.text)
                .filter(Boolean)
                .join("\n\n");
              return (
                <article
                  key={turn.key}
                  className="rw-message rw-message-assistant"
                  aria-label="Resposta do agente"
                >
                  <header className="rw-message-author">
                    <span className="rw-agent-small" aria-hidden="true">
                      o_
                    </span>
                    <span>{engineLabel(first.engine ?? selected.engine)}</span>
                    {at && (
                      <time className="rw-message-time" dateTime={at} title={absoluteTime(at)}>
                        {relativeTime(at)}
                      </time>
                    )}
                    {prose && (
                      <CopyButton
                        text={prose}
                        label="Copiar resposta"
                        hideLabel
                        className="rw-message-copy"
                      />
                    )}
                  </header>
                  {turn.messages.map((message) => (
                    <Fragment key={message.id}>
                      {message.activity && (
                        <details className="rw-activity-fold">
                          <summary>
                            <Icon name="check" size={13} /> Exploração da proposta{" "}
                            <span>{message.activity.length} etapas</span>
                          </summary>
                          <ul>
                            {message.activity.map((entry) => (
                              <li key={entry}>
                                <Icon name="check" size={12} />
                                {entry}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {message.error ? (
                        <p className="rw-message-error" role="alert">
                          <Icon name="close" size={13} />
                          <span>{message.text}</span>
                        </p>
                      ) : message.work ? (
                        <WorkLog
                          entries={message.work}
                          live={liveTurn && latest?.id === message.id}
                        />
                      ) : message.text ? (
                        <ChatMarkdown
                          text={message.text}
                          streaming={liveTurn && latest?.id === lastText?.id}
                        />
                      ) : null}
                    </Fragment>
                  ))}
                </article>
              );
            })}
            <ApprovalList
              approvals={workspace.approvals.of(selected.id)}
              answering={workspace.approvals.answering}
              error={workspace.approvals.error}
              onAnswer={(approval, reply) => void workspace.approvals.answer(approval, reply)}
            />
            {working && (
              <div className="rw-thinking" role="status">
                <Spinner />
                <span>
                  {workspace.approvals.awaiting.has(selected.id)
                    ? "Aguardando sua aprovação"
                    : server
                      ? "Sessão em execução no servidor"
                      : "Preparando uma resposta de demonstração…"}
                </span>
                <ElapsedTimer active={working} />
              </div>
            )}
          </div>
        )}
      </section>
      {selected && behind && (
        <button
          type="button"
          className={`rw-jump-latest${unseen ? " has-new" : ""}`}
          onClick={jumpToLatest}
        >
          <Icon name="arrow" size={13} />
          {unseen ? "Novo conteúdo" : "Ir para o fim"}
          {unseen && <span className="rw-jump-dot" aria-hidden="true" />}
        </button>
      )}
      <span className="rw-sr-only" role="status">
        {unseen ? "Novo conteúdo na conversa" : ""}
      </span>
    </div>
  );
}

const TEXT_ARTIFACT_EXT = /\.(?:md|markdown|json|log|txt)$/i;

function isImageArtifact(artifact: TaskArtifact): boolean {
  return !!artifact.mimeType?.startsWith("image/");
}

function isTextArtifact(artifact: TaskArtifact): boolean {
  if (artifact.mimeType?.startsWith("text/")) return true;
  if (artifact.mimeType === "application/json") return true;
  return TEXT_ARTIFACT_EXT.test(artifact.fileName ?? artifact.title);
}

function formatArtifactSize(sizeBytes?: number): string | null {
  if (sizeBytes == null || !Number.isFinite(sizeBytes)) return null;
  if (sizeBytes === 0) return "0 KB";
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

// <img>/<a>/fetch on file endpoints pass the access key in the query string
// (the server accepts it there when Authorization headers cannot be attached).
function withApiKey(url: string): string {
  const key = getApiKey();
  if (!key) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}api_key=${encodeURIComponent(key)}`;
}

function ArtifactPreviewModal({
  artifact,
  onClose,
}: {
  artifact: TaskArtifact;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const href = withApiKey(artifact.downloadUrl as string);
  const isImage = isImageArtifact(artifact);
  const isText = !isImage && isTextArtifact(artifact);
  const displayName = artifact.fileName ?? artifact.title;
  const sizeLabel = formatArtifactSize(artifact.sizeBytes);
  const metaParts = [
    artifact.fileName && artifact.title && artifact.fileName !== artifact.title
      ? artifact.title
      : null,
    sizeLabel,
  ].filter(Boolean);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    if (typeof element.showModal === "function") {
      if (!element.open) element.showModal();
    } else {
      element.setAttribute("open", "");
    }
    element.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      if (typeof element.close === "function") {
        if (element.open) element.close();
      } else {
        element.removeAttribute("open");
      }
    };
  }, []);

  const textPreview = useQuery({
    queryKey: ["task-artifact-text", artifact.id, href],
    queryFn: async ({ signal }) => {
      const response = await fetch(href, { signal });
      if (!response.ok) {
        throw new Error(`Não foi possível carregar o arquivo (HTTP ${response.status}).`);
      }
      return response.text();
    },
    enabled: isText,
    retry: false,
  });

  return (
    <dialog
      ref={dialogRef}
      className="rw-dialog rw-artifact-dialog"
      aria-labelledby="rw-artifact-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="rw-artifact-dialog-surface">
        <div className="rw-dialog-heading rw-artifact-dialog-head">
          <div className="rw-artifact-dialog-title">
            <h2 id="rw-artifact-dialog-title" title={displayName}>
              {displayName}
            </h2>
            {metaParts.length > 0 && <p>{metaParts.join(" · ")}</p>}
          </div>
          <div className="rw-artifact-dialog-actions">
            <a className="rw-artifact-download" href={href} download={displayName}>
              <Icon name="download" size={13} />
              <span>Baixar</span>
            </a>
            <button
              type="button"
              className="rw-icon-button"
              data-autofocus
              onClick={onClose}
              aria-label="Fechar visualização"
            >
              <Icon name="close" />
            </button>
          </div>
        </div>
        <div className="rw-artifact-dialog-body">
          {isImage ? (
            <div className="rw-artifact-image-wrap">
              <img className="rw-artifact-image" src={href} alt={artifact.title} />
            </div>
          ) : isText ? (
            textPreview.isLoading ? (
              <div className="rw-artifact-state" role="status">
                <Spinner size={14} />
                <span>Carregando conteúdo…</span>
              </div>
            ) : textPreview.isError ? (
              <div className="rw-artifact-state is-error" role="alert">
                <span>
                  {textPreview.error instanceof Error
                    ? textPreview.error.message
                    : "Não foi possível carregar a visualização deste arquivo."}
                </span>
              </div>
            ) : (
              <pre className="rw-artifact-pre">{textPreview.data}</pre>
            )
          ) : (
            <div className="rw-artifact-binary">
              <Icon name="file" size={28} />
              <p>Pré-visualização indisponível para este tipo de arquivo.</p>
              <a className="rw-artifact-download is-primary" href={href} download={displayName}>
                <Icon name="download" size={14} />
                <span>Baixar arquivo</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Inline evidence for the open session: clicking opens an in-app preview modal. */
export function ArtifactsStrip({ taskId }: { taskId: string }) {
  const [preview, setPreview] = useState<TaskArtifact | null>(null);
  const artifacts = useQuery({
    queryKey: ["task-artifacts", taskId],
    queryFn: () => api.tasks.artifacts(taskId),
    retry: false,
    refetchInterval: 30_000,
  });
  const items = (artifacts.data ?? []).filter((artifact) => artifact.downloadUrl);
  // biome-ignore lint/correctness/useExhaustiveDependencies: close open preview when switching sessions.
  useEffect(() => {
    setPreview(null);
  }, [taskId]);
  if (items.length === 0) return null;
  return (
    <section className="rw-artifacts" aria-label="Evidências da sessão">
      <header>
        <Icon name="file" size={13} />
        <span>Evidências</span>
        <small>{items.length}</small>
      </header>
      <div className="rw-artifacts-row">
        {items.map((artifact) => {
          const inline = isImageArtifact(artifact);
          const sizeLabel = formatArtifactSize(artifact.sizeBytes);
          return (
            <button
              key={artifact.id}
              type="button"
              className={inline ? "rw-artifact-thumb" : "rw-artifact-file"}
              onClick={() => setPreview(artifact)}
              title={`${artifact.title}${sizeLabel ? ` · ${sizeLabel}` : ""}`}
            >
              {inline ? (
                <img
                  src={withApiKey(artifact.downloadUrl as string)}
                  alt={artifact.title}
                  loading="lazy"
                />
              ) : (
                <>
                  <Icon name="file" size={16} />
                  <span>{artifact.fileName ?? artifact.title}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      {preview && <ArtifactPreviewModal artifact={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}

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
  const { selected, project, server } = workspace;
  const working = selected?.status === "working";
  // A conversational session can switch model for its next turn, like Claude Code.
  const canSwitchModel = !!selected?.conversational && server;
  const modelEngine = selected ? workspace.nextEngine || selected.engine : workspace.engine;
  const models = useQuery({
    queryKey: ["prototype-harness-models", modelEngine],
    queryFn: () => api.engines.harnessModels(modelEngine),
    // Only these harnesses publish a model catalog; others run with their default model.
    enabled: server && HARNESS_CATALOG.has(modelEngine) && (!selected || canSwitchModel),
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
  const efforts = server
    ? (models.data?.find((model) => model.id === workspace.model)?.efforts ?? [])
    : ["low", "medium", "high"];
  const engineOptions = server
    ? (workspace.engines.data ?? []).filter(
        (engine) =>
          engine.available &&
          (engine.supportsResume || engine.name === "opencode" || engine.name === "claude-code")
      )
    : [
        { name: "opencode", displayName: "OpenCode" },
        { name: "claude-code", displayName: "Claude Code" },
      ];
  const selectedEngine = selected ? workspace.nextEngine || selected.engine : workspace.engine;
  const engineName = (name: string) =>
    workspace.engines.data?.find((engine) => engine.name === name)?.displayName ?? name;
  const [recall, setRecall] = useState<{ text: string; draft: string } | null>(null);
  const position = recall?.draft === draft ? history.indexOf(recall.text) : -1;
  const composedText = history[position] ?? draft;
  const send = async () => {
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
        <ErrorNotice
          error={
            workspace.sendError ||
            models.error ||
            workspace.branches.error ||
            workspace.engines.error
          }
        />
        {server && selected && !selected.conversational ? (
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
              <textarea
                ref={field}
                aria-label="Mensagem para o agente"
                aria-describedby="rw-composer-hint"
                aria-keyshortcuts="Enter"
                placeholder={
                  working
                    ? "O agente está trabalhando…"
                    : selected
                      ? "Continue a conversa ou descreva o próximo passo…"
                      : "Descreva o que você quer construir…"
                }
                rows={2}
                value={composedText}
                disabled={working || workspace.sending}
                title="Shift+Enter quebra a linha · ↑/↓ recupera prompts anteriores"
                onChange={(e) => {
                  setRecall(null);
                  setDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter" && !e.shiftKey) {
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
                    aria-label={server ? "Parar execução" : "Parar demonstração"}
                  >
                    {workspace.sending ? <Spinner size={12} /> : <Icon name="stop" size={14} />}
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="rw-send"
                    disabled={
                      !composedText.trim() ||
                      workspace.sending ||
                      !project ||
                      (server && !selected && !workspace.engines.data)
                    }
                    title={server && !selected ? "Criar sessão (Enter)" : "Enviar (Enter)"}
                    aria-label={server && !selected ? "Criar sessão" : "Enviar mensagem"}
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
                        {(server ? (workspace.branches.data ?? []) : ["demo/interface-preview"])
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
                {!selected && server && workspace.repoProjects.length > 0 && (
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
                {!selected && server && (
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
                    ? engineOptions.filter(
                        (engine) => !server || ("supportsResume" in engine && engine.supportsResume)
                      )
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
                  models={
                    server
                      ? (models.data ?? []).filter(
                          (model) =>
                            !selected || workspace.nextEngine || model.id !== selected.model
                        )
                      : [{ id: "demo/modelo-exemplo", name: "demo/modelo-exemplo", efforts: [] }]
                  }
                  loading={!!server && models.isFetching}
                  onRefresh={server ? () => void models.refetch() : undefined}
                  refreshing={!!server && models.isFetching && models.data !== undefined}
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
                    disabled={!server && !!selected}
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
                {server && !selected && project && (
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
          {server
            ? selected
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
                : "Crie a sessão e abra o terminal para iniciar este harness."
            : "Protótipo interativo · respostas e comandos demonstrativos"}
        </p>
      </div>
    </div>
  );
}

export function TerminalView({ workspace }: { workspace: Workspace }) {
  const [lines, setLines] = useState([
    "Terminal de demonstração",
    "Experimente: help, pwd, git status, clear",
    "",
  ]);
  const [command, setCommand] = useState("");
  const [copied, setCopied] = useState(false);
  const output = useRef<HTMLPreElement>(null);
  const lineCount = lines.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll after a simulated terminal command adds output.
  useEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [lineCount]);
  const text = workspace.server
    ? workspace.logs.map((log) => `[${log.stream}] ${log.content}`).join("\n")
    : lines.join("\n");
  const run = () => {
    const input = command.trim();
    if (!input) return;
    const result =
      input === "pwd"
        ? `/demo/workspaces/${workspace.project?.name ?? "project"}`
        : input === "git status"
          ? `On branch ${workspace.selected?.branch ?? "main"}\n${workspace.selected?.changes.length ?? 0} arquivos na revisão demonstrativa.`
          : input === "help"
            ? "Comandos disponíveis: help, pwd, git status, clear\nNenhum comando é executado no servidor."
            : `Comando não disponível na demonstração: ${input}\nDigite help para ver as opções.`;
    setLines((previous) => (input === "clear" ? [] : [...previous, `$ ${input}`, result, ""]));
    setCommand("");
  };
  return (
    <div className="rw-terminal-view">
      <div className="rw-view-heading">
        <div>
          <h2>{workspace.server ? "Logs da sessão" : "Terminal"}</h2>
          <p>
            {workspace.server
              ? "Saída persistida pelo servidor. Esta visualização é somente leitura."
              : "Um terminal no contexto da mesma sessão. Comandos locais simulados."}
          </p>
        </div>
        <Button
          variant="subtle"
          iconStart={<Icon name={copied ? "check" : "copy"} />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copiado" : "Copiar saída"}
        </Button>
      </div>
      <div className="rw-terminal">
        <div className="rw-terminal-bar">
          <span className="rw-status-dot waiting" />
          <span>
            {workspace.project?.name} <span className="rw-dim">—</span> {workspace.selected?.branch}
          </span>
          <span className="rw-terminal-label">
            {workspace.server ? "HISTÓRICO" : "DEMONSTRAÇÃO"}
          </span>
        </div>
        <section aria-label="Saída do terminal" className="rw-code-output">
          <pre ref={output}>{text || "Sem saída disponível."}</pre>
        </section>
        {!workspace.server && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <span aria-hidden="true">❯</span>
            <input
              aria-label="Comando de demonstração"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Digite um comando…"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="submit"
              className="rw-icon-button"
              aria-label="Executar comando demonstrativo"
            >
              <Icon name="arrow" size={15} />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/** Claude Code–style "Create PR" / "View PR" for a conversational session. */
export function PullRequestActions({ workspace }: { workspace: Workspace }) {
  const { selected, server } = workspace;
  const diff = useSessionDiff(workspace);
  if (!server || !selected?.conversational) return null;
  const action = resolvePublishAction({
    working: selected.status === "working",
    publishing: workspace.publishing,
    prUrl: selected.prUrl,
    changedFiles: diff.data ? diff.data.files.length : null,
  });
  return (
    <span className="rw-pr-actions">
      {selected.prUrl && (
        <Button
          href={selected.prUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Ver PR"
          iconStart={<Icon name="branch" size={13} />}
        >
          <span className="rw-desktop-label">Ver PR</span>
        </Button>
      )}
      <Button
        variant={action.primary ? "primary" : "default"}
        loading={action.label === "Publicando…"}
        disabled={action.disabled}
        aria-label={action.label === "Publicando…" ? undefined : action.label}
        title={action.hint}
        aria-describedby="rw-publish-hint"
        onClick={() => void workspace.createPullRequest()}
      >
        {action.label === "Atualizar PR" ? (
          <>
            Atualizar<span className="rw-desktop-label"> PR</span>
          </>
        ) : (
          action.label
        )}
      </Button>
      <span id="rw-publish-hint" className="rw-sr-only">
        {action.hint}
      </span>
      {workspace.publishError && (
        <span className="rw-pr-error" role="alert">
          {workspace.publishError}
        </span>
      )}
    </span>
  );
}

export function ChangesView({ workspace }: { workspace: Workspace }) {
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const diff = useSessionDiff(workspace);
  const changes: Change[] = workspace.server
    ? (diff.data?.files ?? []).map((file) => ({ ...file, patch: "" }))
    : (workspace.selected?.changes ?? []);
  const current = changes.find((file) => file.path === path) ?? changes[0];
  const patch = useQuery({
    queryKey: ["unified-prototype", "patch", workspace.selected?.id, current?.path],
    queryFn: () => api.tasks.diffFile(workspace.selected?.id ?? "", current?.path ?? ""),
    enabled: workspace.server && !!current,
    refetchInterval: workspace.server ? 5_000 : false,
    retry: false,
  });
  const content = workspace.server ? (patch.data?.patch ?? "") : (current?.patch ?? "");
  const total = changes.reduce(
    (sum, file) => ({ add: sum.add + file.additions, remove: sum.remove + file.deletions }),
    { add: 0, remove: 0 }
  );
  return (
    <div className="rw-changes-view">
      <div className="rw-view-heading">
        <div>
          <h2>
            Revisar alterações <Badge>{changes.length}</Badge>
          </h2>
          <p>
            {workspace.server
              ? "Alterações disponíveis na API do servidor."
              : "Exemplos de diff para explorar a experiência de revisão."}
          </p>
        </div>
        <span className="rw-change-totals">
          <span>+{total.add}</span>
          <span>−{total.remove}</span>
        </span>
      </div>
      {diff.isLoading && workspace.server ? (
        <Skeleton label="Carregando alterações." rows={4} />
      ) : diff.isError ? (
        <div className="rw-alert" role="alert">
          Não foi possível consultar as alterações.{" "}
          <button type="button" onClick={() => void diff.refetch()}>
            Tentar novamente
          </button>
        </div>
      ) : changes.length === 0 ? (
        <EmptyState
          className="rw-empty-slot"
          icon={<Icon name="code" size={28} />}
          title="Nenhuma alteração para revisar"
          description="Os arquivos aparecerão aqui quando houver um diff disponível."
        />
      ) : (
        <div className="rw-diff-layout">
          <nav aria-label="Arquivos alterados">
            <label className="rw-search">
              <Icon name="search" size={14} />
              <input
                aria-label="Filtrar arquivos"
                placeholder="Filtrar arquivos…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {changes
              .filter((file) => file.path.toLowerCase().includes(filter.toLowerCase()))
              .map((file) => (
                <button
                  type="button"
                  key={file.path}
                  className={file.path === current?.path ? "selected" : ""}
                  onClick={() => {
                    setPath(file.path);
                    setCopied(false);
                  }}
                >
                  <Icon name="file" size={14} />
                  <span title={file.path}>{file.path.split("/").pop()}</span>
                  <small>+{file.additions}</small>
                </button>
              ))}
          </nav>
          <div className="rw-diff">
            <div className="rw-diff-header">
              <span title={current?.path}>{current?.path}</span>
              <button
                type="button"
                className="rw-icon-button"
                aria-label={copied ? "Patch copiado" : "Copiar patch"}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(content);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                <Icon name={copied ? "check" : "copy"} size={14} />
              </button>
            </div>
            {patch.isError ? (
              <p className="rw-inline-state" role="alert">
                Não foi possível carregar este arquivo.
              </p>
            ) : (
              <section aria-label="Diff do arquivo" className="rw-code-output">
                <pre>
                  {content.split("\n").map((line, index) => (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: immutable diff rows are identified by their line number.
                      key={`${index}-${line}`}
                      className={
                        line.startsWith("+")
                          ? "added"
                          : line.startsWith("-")
                            ? "removed"
                            : line.startsWith("@@")
                              ? "hunk"
                              : ""
                      }
                    >
                      <span className="rw-line-number">{index + 1}</span>
                      {line || " "}
                      {"\n"}
                    </span>
                  ))}
                </pre>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SessionOverview({
  workspace,
  query,
  onOpen,
}: {
  workspace: Workspace;
  query: string;
  onOpen: (id: string) => void;
}) {
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const [scope, setScope] = useState<"active" | "archived">("active");
  const showArchived = scope === "archived";
  const pool = showArchived ? workspace.archivedSessions : workspace.sessions;
  const sessions = pool.filter((s) =>
    `${s.title} ${workspace.projects.find((p) => p.id === s.projectId)?.name}`
      .toLowerCase()
      .includes(query.toLowerCase())
  );
  return (
    <div className="rw-overview">
      <div className="rw-view-heading">
        <div>
          <p className="rw-eyebrow">SEU ESPAÇO DE TRABALHO</p>
          <h1>Todas as sessões</h1>
          <p>
            {showArchived
              ? "Sessões arquivadas podem ser restauradas a qualquer momento."
              : "Encontre uma conversa e continue de onde parou."}
          </p>
        </div>
        <div className="rw-overview-filter" role="tablist" aria-label="Filtro de sessões">
          <button
            type="button"
            role="tab"
            aria-selected={!showArchived}
            className={!showArchived ? "selected" : ""}
            onClick={() => setScope("active")}
          >
            Ativas ({workspace.sessions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={showArchived}
            className={showArchived ? "selected" : ""}
            onClick={() => setScope("archived")}
          >
            Arquivadas ({workspace.archivedSessions.length})
          </button>
        </div>
        <label className="rw-group-by">
          Agrupar por
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
            {(Object.keys(GROUP_LABELS) as GroupBy[]).map((key) => (
              <option key={key} value={key}>
                {GROUP_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
        <Badge>{sessions.length}</Badge>
      </div>
      <div className="rw-session-table">
        <div className="rw-table-heading">
          <span>Sessão</span>
          <span>Projeto</span>
          <span>Estado</span>
          <span className="rw-sr-only">Ação</span>
        </div>
        {sessions.length === 0 ? (
          <EmptyState
            className="rw-empty-slot"
            icon={<Icon name={showArchived ? "archive" : "activity"} size={26} />}
            title={
              query
                ? "Nenhuma sessão encontrada"
                : showArchived
                  ? "Nenhuma sessão arquivada"
                  : "Tudo em dia por aqui"
            }
            description={
              query
                ? "Experimente buscar outro nome ou projeto."
                : showArchived
                  ? "Quando você arquivar uma sessão, ela aparecerá aqui para restauração."
                  : "Novas execuções e revisões aparecerão neste espaço."
            }
          />
        ) : (
          groupSessions(sessions, groupBy, workspace.projects).flatMap((group) => [
            ...(group.label
              ? [
                  <h2 key={`group-${group.key}`} className="rw-group-heading">
                    {group.label}
                    <Badge>{group.sessions.length}</Badge>
                  </h2>,
                ]
              : []),
            ...group.sessions.map((session) => (
              <div className="rw-session-table-row" key={session.id}>
                <button
                  type="button"
                  className="rw-session-table-main"
                  onClick={() => {
                    if (!showArchived) onOpen(session.id);
                  }}
                >
                  <span>
                    <strong>{session.title}</strong>
                    <small>
                      {session.engine} <span>·</span> {session.branch}
                    </small>
                  </span>
                  <span className="rw-table-project">
                    {workspace.projects.find((p) => p.id === session.projectId)?.name}
                  </span>
                  <span className="rw-state">
                    <i className={`rw-status-dot ${session.status}`} />
                    {showArchived ? "Arquivada" : STATUS[session.status]}
                  </span>
                </button>
                <Button
                  variant="subtle"
                  disabled={workspace.archivingId === session.id}
                  onClick={() =>
                    void (showArchived
                      ? workspace.restoreSession(session.id)
                      : workspace.archiveSession(session.id))
                  }
                >
                  {showArchived ? "Restaurar" : "Arquivar"}
                </Button>
              </div>
            )),
          ])
        )}
      </div>
    </div>
  );
}
