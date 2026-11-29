import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { Skeleton } from "../../../ui/Skeleton";
import { Icon } from "../Icon";
import type { useRemoteWorkspace } from "../useRemoteWorkspace";
import { DeleteProject } from "./DeleteProject";
import { ActionFeedback, ErrorNotice, useAction } from "./feedback";

type Workspace = ReturnType<typeof useRemoteWorkspace>;

export function ProjectsSection({ workspace }: { workspace: Workspace }) {
  const [url, setUrl] = useState("");
  const action = useAction();
  const removal = useAction();
  const [projectName, setProjectName] = useState("");
  const [projectRepoIds, setProjectRepoIds] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const groups = useQuery({
    queryKey: ["workspace-projects"],
    queryFn: api.projects.list,
    retry: false,
  });
  const projects = useQuery({
    queryKey: ["prototype-connected-repos"],
    queryFn: api.repos.list,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some((repo) => repo.status === "cloning" || repo.status === "pending")
        ? 3000
        : false,
  });
  const reload = () =>
    Promise.all([
      projects.refetch(),
      groups.refetch(),
      workspace.data.refetch(),
      queryClient.invalidateQueries({ queryKey: ["remote-projects"] }),
    ]);
  const sessionCount = (repoId: string) =>
    [...workspace.sessions, ...workspace.archivedSessions].filter((s) => s.projectId === repoId)
      .length;
  return (
    <>
      <ActionFeedback action={removal} />
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Projetos do workspace</h2>
          <p>
            Um projeto agrupa vários repositórios, e o mesmo repositório pode estar em mais de um
            projeto. A sessão escolhe o projeto e as branches inicial e alvo do PR.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              "project",
              async () => {
                await api.projects.create({
                  name: projectName.trim(),
                  repoIds: projectRepoIds,
                });
                setProjectName("");
                setProjectRepoIds([]);
                await groups.refetch();
                await queryClient.invalidateQueries({ queryKey: ["remote-projects"] });
              },
              "Projeto criado."
            );
          }}
        >
          <label>
            Nome do projeto
            <input
              required
              aria-label="Nome do projeto"
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              placeholder="Produto, Plataforma, Site"
            />
          </label>
          <fieldset className="rw-project-repos">
            <legend>Repositórios</legend>
            {projects.data?.map((repo) => (
              <label key={repo.id} className="rw-check">
                <input
                  type="checkbox"
                  checked={projectRepoIds.includes(repo.id)}
                  onChange={(event) =>
                    setProjectRepoIds((current) =>
                      event.target.checked
                        ? [...current, repo.id]
                        : current.filter((id) => id !== repo.id)
                    )
                  }
                />
                <span>{repo.name}</span>
              </label>
            ))}
            {projects.data?.length === 0 && (
              <small className="rw-field-hint">Conecte um repositório primeiro.</small>
            )}
          </fieldset>
          <Button
            type="submit"
            variant="primary"
            loading={action.busy === "project"}
            disabled={!projectName.trim() || !!action.busy}
          >
            {action.busy ? "Criando." : "Criar projeto"}
          </Button>
        </form>
        {action.notice && (
          <p role="status" className="rw-success">
            {action.notice}
          </p>
        )}
        <div className="rw-connected-projects">
          {groups.data?.map((group) => (
            <div className="rw-plugin-row" key={group.id}>
              <Icon name="folder" />
              <div>
                <strong>{group.name}</strong>
                <small>
                  {group.repoIds.length} repositório{group.repoIds.length === 1 ? "" : "s"}:{" "}
                  {group.repoIds
                    .map((id) => projects.data?.find((repo) => repo.id === id)?.name ?? id)
                    .join(", ")}
                </small>
              </div>
              <DeleteProject
                name={group.name}
                consequence="O agrupamento é removido. Repositórios e sessões continuam."
                busy={removal.busy === `group-${group.id}`}
                disabled={!!removal.busy}
                onConfirm={() =>
                  void removal.run(
                    `group-${group.id}`,
                    async () => {
                      await api.projects.remove(group.id);
                      await reload();
                    },
                    `Projeto ${group.name} excluído.`
                  )
                }
              />
            </div>
          ))}
          {groups.isLoading && <Skeleton label="Carregando projetos do workspace." rows={2} />}
          {groups.data?.length === 0 && (
            <p className="rw-section-note">Nenhum projeto do workspace ainda.</p>
          )}
        </div>
      </section>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Projetos conectados</h2>
          <p>
            Cada projeto é um repositório Git em que as sessões trabalham, em workspaces isolados.
            Repositórios privados precisam do GitHub conectado.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              "add",
              async () => {
                await api.repos.create({ url: url.trim() });
                setUrl("");
                await projects.refetch();
                await workspace.data.refetch();
              },
              "Projeto adicionado ao ambiente."
            );
          }}
        >
          <label>
            URL ou caminho Git
            <input
              required
              aria-label="Repositório do projeto"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://github.com/owner/projeto"
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            loading={action.busy === "add"}
            disabled={!url.trim() || !!action.busy}
          >
            {action.busy ? "Adicionando…" : "Adicionar projeto"}
          </Button>
          {!url.trim() && (
            <small className="rw-field-hint">Cole a URL do repositório para continuar.</small>
          )}
        </form>
        <ErrorNotice error={action.error || projects.error} />
        {action.notice && (
          <p role="status" className="rw-success">
            {action.notice}
          </p>
        )}
        <div className="rw-connected-projects">
          {projects.data?.map((repo) => (
            <div className="rw-plugin-row" key={repo.id}>
              <Icon name="folder" />
              <div>
                <strong>{repo.name}</strong>
                <small>
                  {repo.defaultBranch} ·{" "}
                  {repo.status === "ready"
                    ? "Pronto para novas sessões"
                    : repo.status === "error"
                      ? (repo.errorMessage ?? "Falha ao clonar")
                      : "Preparando repositório…"}
                </small>
                <small className="rw-project-default">
                  {repo.defaultModel || repo.defaultEngine
                    ? `Modelo padrão: ${[repo.defaultEngine, repo.defaultModel].filter(Boolean).join(" · ")}`
                    : "Sem modelo padrão do projeto."}
                </small>
              </div>
              {(repo.defaultModel || repo.defaultEngine) && (
                <Button
                  loading={action.busy === `default-${repo.id}`}
                  disabled={!!action.busy}
                  onClick={() =>
                    void action.run(
                      `default-${repo.id}`,
                      async () => {
                        await api.repos.updateDefaults(repo.id, {
                          defaultEngine: null,
                          defaultModel: null,
                        });
                        await projects.refetch();
                        await workspace.data.refetch();
                      },
                      "Padrão do projeto removido."
                    )
                  }
                >
                  Limpar padrão
                </Button>
              )}
              <DeleteProject
                name={repo.name}
                consequence={`Exclui daqui o projeto e ${sessionCount(repo.id)} sessão(ões), com conversas e histórico. Nada é apagado no GitHub ou no provedor Git.`}
                busy={removal.busy === `repo-${repo.id}`}
                disabled={!!removal.busy}
                onConfirm={() =>
                  void removal.run(
                    `repo-${repo.id}`,
                    async () => {
                      await api.repos.remove(repo.id);
                      await reload();
                    },
                    `Projeto ${repo.name} excluído.`
                  )
                }
              />
            </div>
          ))}
          {projects.isLoading && <Skeleton label="Carregando projetos." rows={3} />}
          {projects.data?.length === 0 && (
            <p className="rw-section-note">Nenhum projeto conectado.</p>
          )}
        </div>
      </section>
    </>
  );
}
