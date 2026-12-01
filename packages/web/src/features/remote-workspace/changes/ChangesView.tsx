import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import { EmptyState } from "../../../ui/EmptyState";
import { Skeleton } from "../../../ui/Skeleton";
import { Icon } from "../Icon";
import { useSessionDiff } from "../useSessionDiff";
import type { Workspace } from "../workspaceTypes";
import { totalsByKind } from "./changeStats";
import { type ComposeTarget, DiffFile } from "./DiffFile";
import { formatNotes, useDiffReview } from "./diffNotes";
import { parsePatch } from "./diffParse";

export function ChangesView({
  workspace,
  onNotesSent,
}: {
  workspace: Workspace;
  /** Called after the notes went to the agent, e.g. to show the conversation. */
  onNotesSent?: () => void;
}) {
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const [compose, setCompose] = useState<ComposeTarget | null>(null);
  const [hunk, setHunk] = useState(0);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const diff = useSessionDiff(workspace);
  const sessionId = workspace.selected?.id;
  const review = useDiffReview(sessionId);
  const changes = diff.data?.files ?? [];
  const visible = changes.filter((file) => file.path.toLowerCase().includes(filter.toLowerCase()));
  const current = changes.find((file) => file.path === path) ?? changes[0];
  const patch = useQuery({
    queryKey: ["unified-prototype", "patch", sessionId, current?.path],
    queryFn: () => api.tasks.diffFile(sessionId ?? "", current?.path ?? ""),
    enabled: !!current,
    refetchInterval: 5_000,
    retry: false,
  });
  const content = patch.data?.patch ?? "";
  const parsed = useMemo(() => parsePatch(content), [content]);
  const total = changes.reduce(
    (sum, file) => ({ add: sum.add + file.additions, remove: sum.remove + file.deletions }),
    { add: 0, remove: 0 }
  );
  const kinds = totalsByKind(changes);
  const openNotes = review.notes.filter((note) => !note.resolved);
  const working = workspace.selected?.status === "working";
  const viewed = new Set(review.viewed);
  const select = (next: string) => {
    setPath(next);
    setHunk(0);
    setCompose(null);
    setCopied(false);
  };
  const toggleViewed = (file: string) =>
    review.updateViewed((list) =>
      list.includes(file) ? list.filter((p) => p !== file) : [...list, file]
    );
  const sendNotes = async () => {
    if (!openNotes.length || working || sending) return;
    setSending(true);
    setSendError(null);
    const sent = await workspace.send(formatNotes(openNotes));
    setSending(false);
    if (sent) {
      const ids = new Set(openNotes.map((note) => note.id));
      review.updateNotes((list) => list.filter((note) => !ids.has(note.id)));
      onNotesSent?.();
    } else {
      setSendError("Não foi possível enviar as notas. Elas continuam salvas.");
    }
  };
  const keys = useRef({ visible, current, parsed, hunk });
  keys.current = { visible, current, parsed, hunk };
  // j/k move between files, n/p between hunks, c comments the hunk's first change, v marks the file viewed.
  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
    )
      return;
    const { visible: files, current: file, parsed: patchNow, hunk: at } = keys.current;
    const index = files.findIndex((f) => f.path === file?.path);
    if (event.key === "j" && files[index + 1]) select(files[index + 1].path);
    else if (event.key === "k" && index > 0) select(files[index - 1].path);
    else if (event.key === "n") setHunk(Math.min(at + 1, Math.max(patchNow.hunks.length - 1, 0)));
    else if (event.key === "p") setHunk(Math.max(at - 1, 0));
    else if (event.key === "v" && file) toggleViewed(file.path);
    else if (event.key === "c" && file) {
      const lines = patchNow.hunks[at]?.lines ?? [];
      const line = lines.find((l) => l.kind === "add" || l.kind === "del") ?? lines[0];
      const anchor =
        line?.kind === "del"
          ? { side: "old" as const, no: line.oldNo }
          : { side: "new" as const, no: line?.newNo };
      if (line && anchor.no !== undefined) {
        event.preventDefault();
        setCompose({ path: file.path, side: anchor.side, line: anchor.no, snippet: line.text });
      }
    } else return;
    if (event.key !== "c") event.preventDefault();
  };
  useEffect(() => {
    if (!current && path) setPath("");
  }, [current, path]);
  return (
    <div
      className="rw-changes-view"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the review area takes j/k/n/p/c/v shortcuts while focused.
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-keyshortcuts="j k n p c v"
    >
      <div className="rw-view-heading">
        <div>
          <h2>
            Revisar alterações <span className="rw-heading-count">{changes.length}</span>
          </h2>
          <p>
            {viewed.size > 0
              ? `${[...viewed].filter((p) => changes.some((c) => c.path === p)).length} de ${changes.length} vistos · `
              : ""}
            <kbd>j</kbd>/<kbd>k</kbd> arquivo · <kbd>n</kbd>/<kbd>p</kbd> trecho · <kbd>c</kbd>{" "}
            comentar · <kbd>v</kbd> visto
          </p>
        </div>
        <span className="rw-change-totals">
          <span
            title={`Código +${kinds.code.add} −${kinds.code.del} · Testes +${kinds.test.add} −${kinds.test.del} · Gerado +${kinds.generated.add} −${kinds.generated.del}`}
          >
            +{total.add}
          </span>
          <span>−{total.remove}</span>
        </span>
        <button
          type="button"
          className="rw-send-notes"
          disabled={!openNotes.length || working || sending}
          title={
            working
              ? "Aguarde o turno terminar"
              : "Envia as notas abertas como uma mensagem ao agente da sessão"
          }
          onClick={() => void sendNotes()}
        >
          Enviar notas ao agente{openNotes.length ? ` (${openNotes.length})` : ""}
        </button>
      </div>
      {sendError && (
        <div className="rw-alert" role="alert">
          {sendError}
        </div>
      )}
      {diff.isLoading ? (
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
                  className={`${file.path === current?.path ? "selected" : ""} ${viewed.has(file.path) ? "is-viewed" : ""}`}
                  onClick={() => select(file.path)}
                >
                  <Icon name="file" size={14} />
                  <span title={file.path}>{file.path.split("/").pop()}</span>
                  {viewed.has(file.path) && <Icon name="check" size={12} />}
                  <small>+{file.additions}</small>
                </button>
              ))}
          </nav>
          <div className="rw-diff">
            <div className="rw-diff-header">
              <span title={current?.path}>{current?.path}</span>
              {current && (
                <label className="rw-viewed">
                  <input
                    type="checkbox"
                    checked={viewed.has(current.path)}
                    onChange={() => toggleViewed(current.path)}
                  />
                  Visto
                </label>
              )}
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
                <DiffFile
                  path={current?.path ?? ""}
                  parsed={parsed}
                  notes={review.notes.filter((note) => note.path === current?.path)}
                  compose={compose}
                  focusedHunk={hunk}
                  onCompose={setCompose}
                  onSave={(target, text) => {
                    review.updateNotes((list) => [
                      ...list,
                      { id: crypto.randomUUID(), ...target, text, resolved: false },
                    ]);
                    setCompose(null);
                  }}
                  onToggleResolved={(id) =>
                    review.updateNotes((list) =>
                      list.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n))
                    )
                  }
                  onDelete={(id) => review.updateNotes((list) => list.filter((n) => n.id !== id))}
                />
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
