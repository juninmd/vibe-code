import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { AccessModeSelect } from "../ApprovalCard";
import { ModelPicker } from "../ModelPicker";
import type { useRemoteWorkspace } from "../useRemoteWorkspace";
import { ActionFeedback, useServerSettings } from "./feedback";

type Workspace = ReturnType<typeof useRemoteWorkspace>;

/** Read-only: the deployment decides where turns run, so there is nothing to choose here. */
function WhereAgentsRun() {
  const runner = useQuery({
    queryKey: ["runner-settings"],
    queryFn: api.settings.runner.get,
    retry: false,
  });
  const status = runner.data;
  const pods = status?.settings.runner === "k8s";
  return (
    <section className="rw-settings-card" aria-labelledby="rw-runner-title">
      <div className="rw-card-heading">
        <h2 id="rw-runner-title">Onde os agentes rodam</h2>
        <p>
          {pods
            ? "Cada usuário ganha um pod novo no cluster, isolado dos outros. Não há o que escolher aqui."
            : "Fora de um cluster, os agentes rodam no próprio servidor. No cluster, sempre um pod novo por usuário."}
        </p>
      </div>
      {status && (
        <dl className="rw-settings-facts">
          <div>
            <dt>Modo</dt>
            <dd>{pods ? "Pod por usuário" : "Servidor local"}</dd>
          </div>
          {status.namespace && (
            <div>
              <dt>Namespace</dt>
              <dd>{status.namespace}</dd>
            </div>
          )}
          <div>
            <dt>Pods ativos</dt>
            <dd>{status.activePods}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

/** Agentes: default harness, model and effort for new sessions, plus server capacity. */
export function AgentsSection({ workspace }: { workspace: Workspace }) {
  const { query, action, save } = useServerSettings();
  const [maxAgents, setMaxAgents] = useState("");
  const engines = useQuery({
    queryKey: ["prototype-engines"],
    queryFn: api.engines.list,
    retry: false,
  });
  const models = useQuery({
    queryKey: ["prototype-harness-models", workspace.engine],
    queryFn: () => api.engines.harnessModels(workspace.engine),
    retry: false,
    staleTime: 60_000,
  });
  const selectedModel = models.data?.find((model) => model.id === workspace.model);
  const engineOptions = (engines.data ?? []).filter(
    (engine) =>
      engine.available &&
      (engine.supportsResume || engine.name === "opencode" || engine.name === "claude-code")
  );
  return (
    <>
      <ActionFeedback action={action} error={query.error || engines.error || models.error} />
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Harness padrão para novas sessões</h2>
          <p>
            A preferência fica neste navegador. Quando o projeto tem um modelo padrão, ele tem
            prioridade. Sessões existentes mantêm seu harness e workspace.
          </p>
        </div>
        <div className="rw-settings-form">
          <label>
            Harness
            <select
              aria-label="Harness padrão"
              value={workspace.engine}
              onChange={(event) => {
                workspace.setEngine(event.target.value);
                workspace.setModel("");
                workspace.setEffort("");
              }}
            >
              {!engineOptions.some((engine) => engine.name === workspace.engine) && (
                <option value={workspace.engine}>
                  {engines.data?.find((engine) => engine.name === workspace.engine)?.displayName ??
                    workspace.engine}
                </option>
              )}
              {engineOptions.map((engine) => (
                <option value={engine.name} key={engine.name}>
                  {engine.displayName}
                </option>
              ))}
            </select>
          </label>
          <div className="rw-settings-field">
            <span>Modelo</span>
            <ModelPicker
              ariaLabel="Modelo padrão do harness"
              placement="down"
              wide
              value={workspace.model}
              models={models.data ?? []}
              loading={models.isFetching}
              onRefresh={() => void models.refetch()}
              refreshing={models.isFetching && models.data !== undefined}
              defaultLabel="Padrão do harness"
              onChange={(next) => {
                workspace.setModel(next);
                workspace.setEffort("");
              }}
            />
          </div>
          <div className="rw-settings-field">
            <span>Permissões do agente</span>
            <AccessModeSelect
              supervised={workspace.supervised}
              onChange={workspace.setSupervised}
            />
          </div>
          <p className="rw-section-note">
            Vale para novas sessões do OpenCode; cada sessão pode mudar no compositor. Em pod ou
            local o comportamento é o mesmo.
          </p>
          <label>
            Effort / raciocínio
            <select
              aria-label="Effort padrão"
              value={workspace.effort}
              onChange={(event) => workspace.setEffort(event.target.value)}
              disabled={!selectedModel?.efforts.length}
            >
              <option value="">Padrão do modelo</option>
              {selectedModel?.efforts.map((effort) => (
                <option value={effort} key={effort}>
                  {effort}
                </option>
              ))}
            </select>
          </label>
          <p className="rw-section-note">
            {models.isFetching
              ? "Consultando modelos do harness instalado…"
              : selectedModel && !selectedModel.efforts.length
                ? "Este modelo não anuncia variantes de effort."
                : "Modelos e variantes são consultados no harness instalado."}
          </p>
        </div>
      </section>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Harnesses disponíveis no servidor</h2>
        </div>
        {engines.data?.map((engine) => (
          <div key={engine.name} className="rw-plugin-row">
            <span className={`rw-status-dot ${engine.available ? "waiting" : "failed"}`} />
            <div>
              <strong>{engine.displayName}</strong>
              <small>
                {engine.available
                  ? (engine.version ?? "Instalado")
                  : (engine.setupIssue ?? "Não instalado")}{" "}
                · {engine.activeRuns} execuções
              </small>
            </div>
          </div>
        ))}
      </section>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Concorrência do servidor</h2>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save({ maxAgents: Number(maxAgents) });
          }}
        >
          <label>
            Máximo de agentes simultâneos
            <input
              aria-label="Máximo de agentes"
              type="number"
              min="1"
              max="20"
              required
              value={maxAgents}
              placeholder={String(query.data?.maxAgents ?? 1)}
              onChange={(event) => setMaxAgents(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            loading={action.busy === "save"}
            disabled={!!action.busy || !maxAgents || !query.data}
          >
            Salvar concorrência
          </Button>
        </form>
      </section>
      <WhereAgentsRun />
    </>
  );
}
