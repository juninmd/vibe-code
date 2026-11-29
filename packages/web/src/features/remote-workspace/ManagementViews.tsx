import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RegistryAssetRecord, SkillsEntry } from "@vibe-code/shared";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../../api/client";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { Icon } from "./Icon";
import { importRemoteSkills, type SkillImportProgress, uniqueRemoteSkills } from "./importSkills";
import type { ConnectResult } from "./McpConnections";
import { ErrorNotice, useAction } from "./settings/feedback";
import { SettingsPage } from "./settings/SettingsPage";
import type { useRemoteWorkspace } from "./useRemoteWorkspace";

type Workspace = ReturnType<typeof useRemoteWorkspace>;
export type ManagementPage = "skills" | "plugins" | "agents" | "settings";
export { ErrorNotice };

const LABELS = { skill: "Skill", agent: "Agente", rule: "Regra", workflow: "Workflow" };
export function ManagementViews({
  page,
  workspace,
  compact,
  setCompact,
  inspector,
  setInspector,
  onPage,
  onSource,
  settingsSection,
  connectResult,
}: {
  settingsSection?: string;
  connectResult?: ConnectResult | null;
  page: ManagementPage;
  workspace: Workspace;
  compact: boolean;
  setCompact: (value: boolean) => void;
  inspector: boolean;
  setInspector: (value: boolean) => void;
  onPage: (page: ManagementPage) => void;
  onSource: (source: "demo" | "server") => void;
}) {
  return (
    <div className="rw-management">
      <header className="rw-page-heading">
        <span className="rw-eyebrow">WORKSPACE / RECURSOS E CONEXÕES</span>
        <h1>
          {
            {
              skills: "Biblioteca de skills",
              plugins: "Plugins remotos",
              agents: "Agentes especializados",
              settings: "Configurações",
            }[page]
          }
        </h1>
        <p>
          {
            {
              skills: "Explore as instruções disponíveis para os seus harnesses.",
              plugins: "Traga skills, agentes e regras do GitHub para o seu ambiente.",
              agents: "Consulte os agentes e as skills que compõem cada especialidade.",
              settings:
                "Escolha o que quer fazer: conectar contas, modelos, MCPs ou ajustar os agentes.",
            }[page]
          }
        </p>
      </header>
      <nav className="rw-management-nav" aria-label="Recursos do workspace">
        {(
          [
            ["skills", "Skills"],
            ["plugins", "Plugins remotos"],
            ["agents", "Agentes"],
            ["settings", "Configurações"],
          ] as const
        ).map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-current={page === id ? "page" : undefined}
            className={page === id ? "selected" : ""}
            onClick={() => onPage(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="rw-management-content">
        {page === "skills" && <SkillsPage workspace={workspace} />}
        {page === "plugins" && <PluginsPage />}
        {page === "agents" && <AgentsPage />}
        {page === "settings" && (
          <SettingsPage
            key={settingsSection}
            initialSection={settingsSection}
            connectResult={connectResult}
            workspace={workspace}
            compact={compact}
            setCompact={setCompact}
            inspector={inspector}
            setInspector={setInspector}
            onSource={onSource}
          />
        )}
      </div>
    </div>
  );
}

function SkillsPage({ workspace }: { workspace: Workspace }) {
  const [scope, setScope] = useState("global");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<SkillsEntry | null>(null);
  const query = useQuery({
    queryKey: ["prototype-skills", scope, workspace.project?.id],
    queryFn: () =>
      scope === "project" && workspace.server && workspace.project
        ? api.repos.skills(workspace.project.id)
        : api.skills.index(),
    retry: false,
  });
  const content = useQuery({
    queryKey: ["prototype-skill-content", selected?.filePath],
    queryFn: () => api.skills.content(selected?.filePath ?? ""),
    enabled: !!selected && scope === "global",
    retry: false,
  });
  const entries = query.data
    ? [...query.data.skills, ...query.data.agents, ...query.data.rules, ...query.data.workflows]
    : [];
  const filtered = entries.filter(
    (entry) =>
      (category === "all" || entry.category === category) &&
      `${entry.name} ${entry.description}`.toLowerCase().includes(search.toLowerCase())
  );
  return (
    <>
      <div className="rw-page-tools">
        <label className="rw-search">
          <Icon name="search" />
          <input
            aria-label="Buscar skills"
            placeholder="Buscar por nome ou descrição…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <select
          aria-label="Categoria da skill"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="all">Todas as categorias</option>
          {Object.entries(LABELS).map(([id, label]) => (
            <option value={id} key={id}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Origem das skills"
          value={scope}
          onChange={(event) => {
            setScope(event.target.value);
            setSelected(null);
          }}
        >
          <option value="global">Ambiente do servidor</option>
          {workspace.server && workspace.project && (
            <option value="project">Projeto: {workspace.project.name}</option>
          )}
        </select>
        <Button
          onClick={async () => {
            // The server caches the skill index; reload it so skills added on disk show up.
            if (scope === "global" && workspace.server) await api.skills.refresh().catch(() => {});
            void query.refetch();
          }}
        >
          Atualizar
        </Button>
      </div>
      <ErrorNotice error={query.error} />
      {query.isLoading ? (
        <Skeleton label="Carregando biblioteca." rows={4} />
      ) : (
        <p className="rw-section-note">
          {filtered.length} recursos ·{" "}
          {scope === "global" ? "Disponíveis no servidor" : "Instruções do repositório"}
        </p>
      )}
      <div className="rw-resource-split">
        <section className="rw-resource-list" aria-label="Catálogo de skills">
          {filtered.map((entry) => (
            <button
              type="button"
              key={entry.filePath}
              className={selected?.filePath === entry.filePath ? "selected" : ""}
              onClick={() => setSelected(entry)}
            >
              <span className="rw-resource-type">{LABELS[entry.category]}</span>
              <strong>{entry.name}</strong>
              <small>{entry.description || "Abra para consultar as instruções."}</small>
            </button>
          ))}
          {!query.isLoading && !query.error && filtered.length === 0 && (
            <p className="rw-empty-card">Nenhum recurso encontrado para este filtro.</p>
          )}
        </section>
        <section className="rw-resource-detail" aria-label="Detalhes da skill">
          {selected ? (
            <>
              <h2>{selected.name}</h2>
              <p className="rw-section-note">{selected.description}</p>
              <code className="rw-path">{selected.filePath}</code>
              <ErrorNotice error={content.error} />
              {content.isLoading ? (
                <p role="status">Carregando instruções…</p>
              ) : scope === "project" ? (
                <p>
                  O catálogo do projeto disponibiliza os metadados. As instruções são aplicadas pelo
                  harness no workspace.
                </p>
              ) : (
                <div className="rw-markdown">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {content.data?.content ?? ""}
                  </ReactMarkdown>
                </div>
              )}
            </>
          ) : (
            <div className="rw-detail-placeholder">
              <Icon name="file" size={28} />
              <h2>Conheça as instruções</h2>
              <p>Selecione uma skill para ler o conteúdo e conferir a origem.</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function PluginsPage() {
  const client = useQueryClient();
  const [repo, setRepo] = useState("https://github.com/juninmd/skills");
  const [ref, setRef] = useState("");
  const [source, setSource] = useState<{ repo: string; ref: string } | null>(null);
  const [search, setSearch] = useState("");
  const [review, setReview] = useState<RegistryAssetRecord | null>(null);
  const action = useAction();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [bulk, setBulk] = useState<SkillImportProgress | null>(null);
  const stopBulk = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopBulk.current = true;
    };
  }, []);
  const catalog = useQuery({
    queryKey: ["prototype-plugin-catalog", source],
    queryFn: () => api.skills.plugins.catalog(source?.repo ?? "", source?.ref || undefined),
    enabled: !!source,
    retry: false,
  });
  const installed = useQuery({
    queryKey: ["prototype-plugins"],
    queryFn: api.skills.plugins.list,
    retry: false,
  });
  const content = useQuery({
    queryKey: ["prototype-plugin-review", review?.id, review?.checksum],
    queryFn: () => api.skills.plugins.content(review?.id ?? ""),
    enabled: !!review,
    retry: false,
  });
  const refresh = async () => {
    await installed.refetch();
    await client.invalidateQueries({ queryKey: ["prototype-skills"] });
  };
  const filtered =
    catalog.data?.assets.filter((asset) =>
      `${asset.name} ${asset.path}`.toLowerCase().includes(search.toLowerCase())
    ) ?? [];
  const allSkills = uniqueRemoteSkills(catalog.data?.assets ?? []);
  const importAll = async () => {
    if (!catalog.data || !installed.data || bulkBusy || action.busy) return;
    stopBulk.current = false;
    setStopping(false);
    setBulkBusy(true);
    setBulk({ total: allSkills.length, results: [], current: null, stopped: false });
    try {
      await importRemoteSkills({
        catalog: catalog.data,
        installed: installed.data,
        importSkill: api.skills.plugins.import,
        shouldStop: () => stopBulk.current,
        onProgress: (progress) => {
          if (mounted.current) setBulk(progress);
        },
      });
      await refresh();
    } finally {
      if (mounted.current) setBulkBusy(false);
    }
  };
  return (
    <>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <span className="rw-resource-type">GITHUB</span>
          <h2>Adicionar uma fonte</h2>
          <p>
            Consulte o catálogo e importe os recursos que deseja usar. A branch padrão é detectada
            automaticamente.
          </p>
        </div>
        <form
          className="rw-source-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (bulkBusy || action.busy) return;
            setSource({ repo, ref });
            setReview(null);
            setBulk(null);
          }}
        >
          <label>
            Repositório GitHub
            <input
              required
              disabled={bulkBusy}
              aria-label="Repositório GitHub do plugin"
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
              placeholder="https://github.com/owner/repo"
            />
          </label>
          <label>
            Branch ou tag <small>opcional</small>
            <input
              aria-label="Referência do plugin"
              disabled={bulkBusy}
              value={ref}
              onChange={(event) => setRef(event.target.value)}
              placeholder="Padrão do repositório"
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            loading={catalog.isFetching}
            disabled={catalog.isFetching || bulkBusy || !!action.busy}
          >
            {catalog.isFetching ? "Consultando…" : "Consultar repositório"}
          </Button>
        </form>
      </section>
      <ErrorNotice error={catalog.error || installed.error || action.error} />
      {action.notice && (
        <p className="rw-success" role="status">
          {action.notice}
        </p>
      )}
      {catalog.data && (
        <section className="rw-settings-card">
          <div className="rw-card-heading">
            <h2>{catalog.data.repo}</h2>
            <p>
              {catalog.data.ref} · revisão {catalog.data.commit.slice(0, 8)} ·{" "}
              {catalog.data.assets.length} recursos
            </p>
          </div>
          <div className="rw-bulk-import-actions">
            <Button
              variant="primary"
              loading={bulkBusy}
              disabled={
                bulkBusy ||
                !!action.busy ||
                catalog.isFetching ||
                !installed.data ||
                allSkills.length === 0
              }
              onClick={() => void importAll()}
            >
              {bulkBusy ? "Importando skills…" : `Importar todas as skills (${allSkills.length})`}
            </Button>
            {bulkBusy && (
              <Button
                disabled={stopping}
                onClick={() => {
                  stopBulk.current = true;
                  setStopping(true);
                }}
              >
                {stopping ? "Parando…" : "Parar importação"}
              </Button>
            )}
            <p className="rw-section-note">
              Todas as skills do repositório, incluindo as que estão fora do filtro. As já
              importadas são preservadas; as novas aguardam revisão.
            </p>
          </div>
          {bulk && (
            <section
              className="rw-bulk-import-progress"
              aria-label="Progresso da importação de skills"
              aria-busy={bulkBusy}
            >
              <p role="status">
                {bulkBusy
                  ? bulk.current
                    ? `Importando ${bulk.current}…`
                    : "Preparando importação…"
                  : bulk.stopped
                    ? "Importação interrompida."
                    : "Importação concluída."}{" "}
                {bulk.results.length} de {bulk.total} skills processadas.
              </p>
              <progress
                aria-label="Skills processadas"
                max={bulk.total || 1}
                value={bulk.results.length}
              />
              <p>
                {bulk.results.filter((item) => item.status === "imported").length} importadas para
                revisão · {bulk.results.filter((item) => item.status === "skipped").length} já
                importadas · {bulk.results.filter((item) => item.status === "failed").length} com
                falha
              </p>
              {bulkBusy && stopping && (
                <p className="rw-section-note">A importação para após a skill em andamento.</p>
              )}
              <details>
                <summary>Resultado por skill</summary>
                <ul>
                  {bulk.results.map((item) => (
                    <li
                      key={item.path}
                      className={item.status === "failed" ? "rw-import-failed" : ""}
                    >
                      <strong>{item.name}</strong>
                      <span>{item.message}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          )}
          <label className="rw-search">
            <Icon name="search" />
            <input
              aria-label="Filtrar plugins remotos"
              placeholder="Filtrar recursos do repositório…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="rw-plugin-catalog">
            {filtered.map((asset) => (
              <div className="rw-plugin-row" key={asset.path}>
                <span className="rw-resource-type">{LABELS[asset.category]}</span>
                <div>
                  <strong>{asset.name}</strong>
                  <small>
                    {asset.path} · {asset.files} arquivos
                  </small>
                </div>
                <Button
                  loading={action.busy === asset.path}
                  disabled={!!action.busy || bulkBusy}
                  onClick={() =>
                    void action.run(
                      asset.path,
                      async () => {
                        if (!catalog.data) return;
                        const imported = await api.skills.plugins.import(
                          catalog.data.repo,
                          catalog.data.commit,
                          asset.path
                        );
                        setReview(imported);
                        await refresh();
                      },
                      "Plugin importado para revisão. Leia as instruções antes de ativar."
                    )
                  }
                >
                  {action.busy === asset.path ? "Importando…" : "Importar"}
                </Button>
              </div>
            ))}
          </div>
          {filtered.length === 0 && (
            <p className="rw-section-note">Nenhum recurso compatível encontrado.</p>
          )}
        </section>
      )}
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Plugins do ambiente</h2>
          <p>
            Recursos ativos ficam disponíveis na biblioteca e podem ser aplicados às próximas
            execuções.
          </p>
        </div>
        {installed.isLoading && <p role="status">Carregando plugins…</p>}
        {installed.data
          ?.filter((record) => record.reviewStatus !== "rejected")
          .map((record) => (
            <div className="rw-plugin-row" key={record.id}>
              <span
                className={`rw-status-dot ${record.reviewStatus === "active" ? "waiting" : "review"}`}
              />
              <div>
                <strong>{record.name}</strong>
                <small>
                  {record.sourceRepo} · {record.sourceRef.slice(0, 8)} · {record.fileCount ?? 1}{" "}
                  arquivos · {record.reviewStatus === "active" ? "Ativo" : "Aguardando revisão"}
                </small>
              </div>
              <Button onClick={() => setReview(record)}>Revisar</Button>
              <button
                type="button"
                className="rw-text-button"
                disabled={!!action.busy || bulkBusy}
                onClick={() =>
                  void action.run(
                    record.id,
                    async () => {
                      await api.skills.registry.uninstall(record.id);
                      if (review?.id === record.id) setReview(null);
                      await refresh();
                    },
                    "Plugin removido do ambiente."
                  )
                }
              >
                Remover
              </button>
            </div>
          ))}
        {!installed.isLoading &&
          !installed.data?.some((record) => record.reviewStatus !== "rejected") && (
            <p className="rw-section-note">
              Nenhum plugin importado. Consulte uma fonte GitHub acima.
            </p>
          )}
      </section>
      {review && (
        <section className="rw-settings-card" aria-label="Revisão do plugin">
          <div className="rw-card-heading">
            <h2>Revisar {review.name}</h2>
            <p>
              {review.fileCount ?? 1} arquivos · SHA-256 {review.checksum.slice(0, 16)}…
            </p>
            <a
              href={review.sourceUrl
                .replace("raw.githubusercontent.com", "github.com")
                .replace(`/${review.sourceRef}/`, `/blob/${review.sourceRef}/`)}
              target="_blank"
              rel="noreferrer"
            >
              Conferir origem no GitHub ↗
            </a>
          </div>
          <ErrorNotice error={content.error} />
          {content.isLoading ? (
            <p role="status">Carregando conteúdo…</p>
          ) : (
            <pre className="rw-plugin-preview">{content.data?.content}</pre>
          )}
          {review.reviewStatus === "pending_review" && (
            <div className="rw-form-actions">
              <Button
                variant="primary"
                loading={action.busy === "approve"}
                disabled={!!action.busy || bulkBusy || !content.data}
                onClick={() =>
                  void action.run(
                    "approve",
                    async () => {
                      const updated = await api.skills.plugins.approve(review.id);
                      setReview(updated);
                      await refresh();
                    },
                    "Plugin ativado e disponível na biblioteca."
                  )
                }
              >
                Ativar plugin
              </Button>
              <Button
                loading={action.busy === "reject"}
                disabled={!!action.busy || bulkBusy}
                onClick={() =>
                  void action.run(
                    "reject",
                    async () => {
                      await api.skills.plugins.reject(review.id);
                      setReview(null);
                      await refresh();
                    },
                    "Plugin rejeitado."
                  )
                }
              >
                Rejeitar
              </Button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function AgentsPage() {
  const [search, setSearch] = useState("");
  const [slug, setSlug] = useState("");
  const query = useQuery({
    queryKey: ["prototype-agent-templates"],
    queryFn: api.agentTemplates.list,
    retry: false,
  });
  const selected = query.data?.find((agent) => agent.slug === slug);
  return (
    <>
      <label className="rw-search">
        <Icon name="search" />
        <input
          aria-label="Buscar agentes"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar especialidades…"
        />
      </label>
      <ErrorNotice error={query.error} />
      {query.isLoading && <p role="status">Carregando agentes…</p>}
      <div className="rw-resource-split">
        <div className="rw-resource-list">
          {query.data
            ?.filter((agent) =>
              `${agent.name} ${agent.description}`.toLowerCase().includes(search.toLowerCase())
            )
            .map((agent) => (
              <button
                type="button"
                className={slug === agent.slug ? "selected" : ""}
                key={agent.slug}
                onClick={() => setSlug(agent.slug)}
              >
                <span className="rw-resource-type">{agent.category ?? "Agente"}</span>
                <strong>{agent.name}</strong>
                <small>{agent.description}</small>
              </button>
            ))}
        </div>
        <section className="rw-resource-detail">
          {selected ? (
            <>
              <h2>{selected.name}</h2>
              <p>{selected.description}</p>
              <div className="rw-skill-chips">
                {selected.skills.map((skill) => (
                  <Badge key={skill.source_url}>{skill.cached_name}</Badge>
                ))}
              </div>
              <div className="rw-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{selected.instructions}</ReactMarkdown>
              </div>
            </>
          ) : (
            <div className="rw-detail-placeholder">
              <Icon name="activity" size={28} />
              <h2>Agentes e suas instruções</h2>
              <p>
                Selecione uma especialidade para consultar o comportamento e as skills associadas.
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
