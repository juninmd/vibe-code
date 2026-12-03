import { useQuery } from "@tanstack/react-query";
import type { TaskArtifact } from "@vibe-code/shared";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, getApiKey } from "../../api/client";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Skeleton } from "../../ui/Skeleton";
import { Spinner } from "../../ui/Spinner";
import { ApprovalList } from "./ApprovalCard";
import { ChatMarkdown } from "./ChatMarkdown";
import { CollapsibleUserMessage } from "./CollapsibleUserMessage";
import { ContextMeter } from "./ContextMeter";
import { ConversationFind } from "./ConversationFind";
import { CopyButton } from "./CopyButton";
import {
  absoluteTime,
  extractTurnMinimapEntries,
  FOLLOW_PILL_DELAY_MS,
  type FollowState,
  groupTurns,
  hasNewContent,
  isAtBottom,
  nextFollowState,
  prefersReducedMotion,
  promptBefore,
  relativeTime,
  type TurnMinimapEntry,
} from "./chatView";
import { Icon } from "./Icon";
import { McpAuthNotice } from "./McpConnections";
import { STATUS } from "./model";
import { QuestionList } from "./QuestionCard";
import { QuoteSelection } from "./QuoteSelection";
import { ReasoningBlock } from "./ReasoningBlock";
import { GROUP_LABELS, type GroupBy, groupSessions } from "./surfaces/grouping";
import { TodoPanel } from "./TodoPanel";
import { TurnMinimap } from "./TurnMinimap";
import { useSessionDiff } from "./useSessionDiff";
import { WorkLog } from "./WorkLog";
import type { Workspace } from "./workspaceTypes";
import "./workspace-timeline.css";

export type { Workspace };

/** Branch diff summary; one query shared by the Changes tab and the publish button. */
const _HARNESS_CATALOG = new Set(["opencode", "claude-code"]);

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
          try {
            await onRewind();
          } finally {
            setState("idle");
          }
        }}
      >
        {state === "busy" && <Spinner size={11} />}
        {state === "busy" ? "Voltando…" : "Voltar"}
      </button>
      <button type="button" disabled={state === "busy"} onClick={() => setState("idle")}>
        Cancelar
      </button>
    </fieldset>
  );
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
  return (
    <span className="rw-thinking-timer" aria-hidden="true">
      {`${mins}:${secs}`}
    </span>
  );
}

/** T3 Code–style compact diff summary card right above the composer. */
export function DiffSummaryStrip({
  workspace,
  onChanges,
}: {
  workspace: Workspace;
  onChanges?: () => void;
}) {
  const diff = useSessionDiff(workspace);
  const files = diff.data?.files ?? [];
  if (!workspace.selected?.conversational || files.length === 0) return null;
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
  onQuote,
  onOpenSettings,
  onCompose,
  onRetry,
}: {
  workspace: Workspace;
  onSuggest: (text: string) => void;
  /** Adds a quoted passage of an answer to the composer. */
  onQuote?: (quote: string) => void;
  onOpenSettings?: (section: string) => void;
  /** Focuses the composer from the empty transcript. */
  onCompose?: () => void;
  /** Sends the prompt of a failed turn again, inside the same session. */
  onRetry?: (text: string) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const followRef = useRef<FollowState>({ following: true, behind: false });
  const userScrollingRef = useRef(false);
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousCount = useRef(0);
  const [behind, setBehind] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [activeTurnIndex, setActiveTurnIndex] = useState(0);
  const { selected, messages } = workspace;
  const engineLabel = (name: string) =>
    workspace.engines.data?.find((engine) => engine.name === name)?.displayName ??
    (name === "opencode" ? "OpenCode" : name);
  const count = messages.length;
  const working = selected?.status === "working";
  const turns = groupTurns(messages);
  const minimapEntries = extractTurnMinimapEntries(turns);
  const latest = messages[count - 1];
  // Streaming appends to the same message, so the log count alone would not re-anchor.
  const streamed = latest?.text.length ?? 0;

  const clearPillTimer = () => {
    if (pillTimerRef.current !== null) {
      clearTimeout(pillTimerRef.current);
      pillTimerRef.current = null;
    }
  };
  const syncBehindPill = (nextBehind: boolean) => {
    clearPillTimer();
    if (!nextBehind) {
      setBehind(false);
      setUnseen(false);
      return;
    }
    pillTimerRef.current = setTimeout(() => {
      pillTimerRef.current = null;
      if (followRef.current.behind) setBehind(true);
    }, FOLLOW_PILL_DELAY_MS);
  };
  const markUserScroll = () => {
    userScrollingRef.current = true;
    if (userScrollTimerRef.current !== null) clearTimeout(userScrollTimerRef.current);
    userScrollTimerRef.current = setTimeout(() => {
      userScrollingRef.current = false;
      userScrollTimerRef.current = null;
    }, 220);
  };
  useEffect(
    () => () => {
      if (pillTimerRef.current !== null) clearTimeout(pillTimerRef.current);
      if (userScrollTimerRef.current !== null) clearTimeout(userScrollTimerRef.current);
    },
    []
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different session resets scroll following.
  useEffect(() => {
    followRef.current = nextFollowState(followRef.current, { type: "session-change" });
    previousCount.current = 0;
    clearPillTimer();
    setBehind(false);
    setUnseen(false);
    setActiveTurnIndex(0);
  }, [selected?.id]);
  // Keep active turn index pinned to the latest turn when following.
  useEffect(() => {
    if (followRef.current.following && minimapEntries.length > 0) {
      setActiveTurnIndex(minimapEntries.length - 1);
    }
  }, [minimapEntries.length]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the transcript when a turn, a status or the streamed text changes.
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    // Sending a prompt always lands on it, even if the reader had scrolled up.
    const sent = latest?.role === "user";
    if (!followRef.current.following && !sent) return;
    followRef.current = nextFollowState(
      followRef.current,
      sent ? { type: "user-send" } : { type: "jump" }
    );
    syncBehindPill(false);
    el.scrollTop = el.scrollHeight;
  }, [count, working, streamed]);
  // A viewport change (rotation, window resize) must not strand the reader when they were following.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-observe when another session mounts.
  useEffect(() => {
    const el = scroll.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const keepFollowing = () => {
      if (followRef.current.following) el.scrollTop = el.scrollHeight;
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
  const canFind = !!selected;
  useEffect(() => {
    if (!canFind) {
      setFinding(false);
      return;
    }
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [canFind]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different session starts a fresh search.
  useEffect(() => setFinding(false), [selected?.id]);
  const jumpToLatest = () => {
    const el = scroll.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    followRef.current = nextFollowState(followRef.current, { type: "jump" });
    syncBehindPill(false);
    if (minimapEntries.length > 0) setActiveTurnIndex(minimapEntries.length - 1);
  };
  const jumpToTurn = (entry: TurnMinimapEntry) => {
    const el = scroll.current;
    if (!el) return;
    const target = Array.from(el.querySelectorAll<HTMLElement>("[data-turn-key]")).find(
      (node) => node.dataset.turnKey === entry.key
    );
    followRef.current = nextFollowState(followRef.current, { type: "user-scroll-up" });
    setActiveTurnIndex(entry.index);
    target?.scrollIntoView({
      block: "start",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  };
  const updateActiveTurnFromScroll = (container: HTMLElement) => {
    const nodes = container.querySelectorAll<HTMLElement>("[data-turn-key]");
    if (nodes.length === 0) return;
    const threshold = container.getBoundingClientRect().top + container.clientHeight * 0.35;
    let active = 0;
    nodes.forEach((node, index) => {
      if (node.getBoundingClientRect().top <= threshold) active = index;
    });
    setActiveTurnIndex(active);
  };
  return (
    <div className="rw-conversation-shell">
      {finding && (
        <ConversationFind
          root={scroll}
          refreshKey={count + streamed}
          onClose={() => setFinding(false)}
        />
      )}
      {onQuote && <QuoteSelection container={scroll.current} onQuote={onQuote} />}
      <section
        className="rw-conversation"
        ref={scroll}
        aria-label="Conversa"
        onWheel={(event) => {
          if (event.deltaY < 0) {
            markUserScroll();
            followRef.current = nextFollowState(followRef.current, { type: "user-scroll-up" });
          } else {
            markUserScroll();
          }
        }}
        onTouchStart={markUserScroll}
        onPointerDown={(event) => {
          const el = event.currentTarget;
          if (event.target === el && el.getBoundingClientRect().right - event.clientX <= 20) {
            markUserScroll();
          }
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const next = nextFollowState(followRef.current, {
            type: "scroll",
            atBottom: isAtBottom(el),
            userInitiated: userScrollingRef.current,
          });
          followRef.current = next;
          syncBehindPill(next.behind);
          updateActiveTurnFromScroll(el);
        }}
      >
        {!selected ? (
          <div className="rw-welcome">
            <span className="rw-welcome-symbol" aria-hidden="true">
              <Icon name="code" size={30} />
            </span>
            <h1>O que vamos construir?</h1>
            {workspace.project && (
              <p className="rw-welcome-target">
                Em <strong>{workspace.project.name}</strong>, a partir de {workspace.branch}
              </p>
            )}
            {onOpenSettings && (
              <McpAuthNotice
                onOpen={() => onOpenSettings("mcp")}
                providers={workspace.data.data?.repos.map((repo) => repo.provider)}
              />
            )}
            <p>
              Descreva a tarefa. O agente trabalha num workspace isolado, você acompanha a conversa
              e abre o PR quando quiser.
            </p>
            {workspace.project && (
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
                  {workspace.project && (
                    <>
                      <span className="rw-session-chip is-project" title="Projeto">
                        <Icon name="folder" size={11} />
                        {workspace.project.name}
                      </span>
                      <span>·</span>
                    </>
                  )}
                  {engineLabel(selected.engine)}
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
            {turns.map((turn, turnIndex) => {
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
                    data-turn-key={turn.key}
                    className="rw-message rw-message-user"
                    aria-label="Mensagem do usuário"
                  >
                    <CollapsibleUserMessage text={first.text} forceExpand={finding} />
                    <div className="rw-message-meta">
                      {at && (
                        <time dateTime={at} title={absoluteTime(at)}>
                          {relativeTime(at)}
                        </time>
                      )}
                      <CopyButton text={first.text} label="Copiar mensagem" hideLabel />
                    </div>
                    {first.runId && selected.conversational && !working && (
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
                        <div className="rw-message-error" role="alert">
                          <Icon name="close" size={13} />
                          <span>{message.text}</span>
                          {onRetry && promptBefore(turns, turnIndex) && (
                            <button
                              type="button"
                              className="rw-message-retry"
                              disabled={workspace.sending}
                              onClick={() => onRetry(promptBefore(turns, turnIndex))}
                            >
                              {workspace.sending ? (
                                <Spinner size={11} />
                              ) : (
                                <Icon name="refresh" size={12} />
                              )}
                              Tentar de novo
                            </button>
                          )}
                        </div>
                      ) : message.work ? (
                        <WorkLog
                          entries={message.work}
                          live={liveTurn && latest?.id === message.id}
                        />
                      ) : message.reasoning ? (
                        <ReasoningBlock text={message.text} live={liveTurn} />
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
            <TodoPanel todos={workspace.todos} />
            <ContextMeter
              usage={workspace.usage}
              onCompact={
                selected.conversational && !working
                  ? () => void workspace.send("/compact")
                  : undefined
              }
              compacting={workspace.sending}
            />
            <QuestionList
              questions={workspace.questions.of(selected.id)}
              answering={workspace.questions.answering}
              error={workspace.questions.error}
              onAnswer={(question, reply) => void workspace.questions.answer(question, reply)}
            />
            {working && (
              <div className="rw-thinking" role="status">
                <Spinner />
                <span>
                  {workspace.questions.awaiting.has(selected.id)
                    ? "Aguardando sua resposta"
                    : workspace.approvals.awaiting.has(selected.id)
                      ? "Aguardando sua aprovação"
                      : "Sessão em execução no servidor"}
                </span>
                <ElapsedTimer active={working} />
              </div>
            )}
          </div>
        )}
      </section>
      {selected && (
        <TurnMinimap entries={minimapEntries} activeIndex={activeTurnIndex} onSelect={jumpToTurn} />
      )}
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
                    <span className="rw-heading-count">{group.sessions.length}</span>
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

/** Browser connectivity, so "offline" can be told apart from a server socket that dropped. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false
  );
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** A dropped socket resumes by itself; this only says so, after a grace period for blips. Offline is said at once. */
export function ConnectionNotice({ connected }: { connected: boolean }) {
  const [late, setLate] = useState(false);
  const online = useOnline();
  useEffect(() => {
    if (connected) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), 2_000);
    return () => clearTimeout(timer);
  }, [connected]);
  if (connected && online) return null;
  if (!online) {
    return (
      <div className="rw-readonly-note" role="status">
        Sem internet neste aparelho. A sessão continua no servidor e volta quando a rede voltar.
      </div>
    );
  }
  if (!late) return null;
  return (
    <div className="rw-readonly-note" role="status">
      Conexão perdida. Reconectando… a sessão continua no servidor.
    </div>
  );
}
