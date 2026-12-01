import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { EmptyState } from "../../../ui/EmptyState";
import { Skeleton } from "../../../ui/Skeleton";
import { Icon } from "../Icon";
import { useSessionDiff } from "../useSessionDiff";
import type { Workspace } from "../workspaceTypes";

export function ChangesView({ workspace }: { workspace: Workspace }) {
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const diff = useSessionDiff(workspace);
  const changes = diff.data?.files ?? [];
  const current = changes.find((file) => file.path === path) ?? changes[0];
  const patch = useQuery({
    queryKey: ["unified-prototype", "patch", workspace.selected?.id, current?.path],
    queryFn: () => api.tasks.diffFile(workspace.selected?.id ?? "", current?.path ?? ""),
    enabled: !!current,
    refetchInterval: 5_000,
    retry: false,
  });
  const content = patch.data?.patch ?? "";
  const total = changes.reduce(
    (sum, file) => ({ add: sum.add + file.additions, remove: sum.remove + file.deletions }),
    { add: 0, remove: 0 }
  );
  return (
    <div className="rw-changes-view">
      <div className="rw-view-heading">
        <div>
          <h2>
            Revisar alterações <span className="rw-heading-count">{changes.length}</span>
          </h2>
          <p>Alterações disponíveis na API do servidor.</p>
        </div>
        <span className="rw-change-totals">
          <span>+{total.add}</span>
          <span>−{total.remove}</span>
        </span>
      </div>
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
