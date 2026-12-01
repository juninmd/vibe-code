import { Button } from "../../../ui/Button";
import { resolvePublishAction } from "../gitActions";
import { Icon } from "../Icon";
import { useSessionDiff } from "../useSessionDiff";
import type { Workspace } from "../workspaceTypes";

/** Claude Code–style "Create PR" / "View PR" for a conversational session. */
export function PullRequestActions({ workspace }: { workspace: Workspace }) {
  const { selected } = workspace;
  const diff = useSessionDiff(workspace);
  if (!selected?.conversational) return null;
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
          {selected.status !== "working" && (
            <button
              type="button"
              className="rw-list-link"
              onClick={() =>
                void workspace.send(
                  `Publicar o PR falhou com este erro:\n\n${workspace.publishError}\n\nCorrija a causa e deixe o branch pronto para publicar.`
                )
              }
            >
              Corrigir com IA
            </button>
          )}
        </span>
      )}
    </span>
  );
}
