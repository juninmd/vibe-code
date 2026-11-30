import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { OnboardingCredential, OnboardingState } from "@vibe-code/shared";
import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { ActionFeedback, useAction } from "./feedback";
import { SetupSection } from "./SetupSection";

const STEPS = ["Segredos", "Credenciais", "Iniciar"] as const;
const SOURCE: Record<string, string> = {
  "service-account": "conta de serviço",
  "authorized-user": "gcloud (usuário)",
  metadata: "identidade da nuvem",
};

function useOnboarding() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["onboarding"],
    queryFn: api.integrations.onboarding.get,
    retry: false,
  });
  const refresh = async (next?: OnboardingState) => {
    if (next) client.setQueryData(["onboarding"], next);
    await Promise.all([
      client.invalidateQueries({ queryKey: ["prototype-settings"] }),
      client.invalidateQueries({ queryKey: ["mcp-connections"] }),
    ]);
  };
  return { query, refresh };
}

function SecretsStep({ state, onNext }: { state: OnboardingState; onNext: () => void }) {
  const { refresh } = useOnboarding();
  const action = useAction();
  const [project, setProject] = useState(state.secretManager.project ?? "");
  const [prefix, setPrefix] = useState(state.secretManager.prefix);
  const source = state.secretManager.credentials;
  return (
    <section className="rw-settings-card" aria-label="Fonte de segredos">
      <div className="rw-card-heading">
        <h2>Google Secret Manager</h2>
        <p>
          Guarde as credenciais no Google Cloud e importe tudo de uma vez. Os agentes também ganham
          o MCP para listar, ler e criar segredos.
        </p>
      </div>
      <p className={`rw-onb-source ${source ? "ok" : ""}`}>
        {source
          ? `Credenciais ADC detectadas · ${SOURCE[source]}`
          : "Nenhuma credencial ADC: defina GOOGLE_APPLICATION_CREDENTIALS ou rode gcloud auth application-default login."}
      </p>
      <form
        className="rw-settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(
            "test",
            async () => {
              await refresh(await api.integrations.onboarding.saveSecretManager(project, prefix));
              const { count } = await api.integrations.onboarding.testSecretManager();
              action.setNote(`Conexão ok · ${count} segredos visíveis.`);
            },
            ""
          );
        }}
      >
        <label>
          Projeto Google Cloud
          <input
            value={project}
            onChange={(event) => setProject(event.target.value)}
            placeholder="meu-projeto-123"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          Prefixo dos segredos
          <input
            value={prefix}
            onChange={(event) => setPrefix(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <small>Ex.: {prefix}github-token</small>
        </label>
        <div className="rw-onb-actions">
          <Button variant="primary" type="submit" disabled={!project || Boolean(action.busy)}>
            Salvar e testar conexão
          </Button>
          <Button variant="subtle" onClick={onNext}>
            {state.secretManager.project ? "Continuar" : "Pular, digitar manualmente"}
          </Button>
        </div>
      </form>
      <ActionFeedback action={action} />
    </section>
  );
}

function CredentialRow({
  item,
  hasProject,
  onSaved,
}: {
  item: OnboardingCredential;
  hasProject: boolean;
  onSaved: (state: OnboardingState) => void;
}) {
  const action = useAction();
  const [value, setValue] = useState("");
  const [mirror, setMirror] = useState(hasProject);
  return (
    <li className={item.configured ? "done" : ""}>
      <span
        className="rw-setup-state"
        role="img"
        aria-label={item.configured ? "Configurado" : "Pendente"}
      >
        {item.configured ? "✓" : "○"}
      </span>
      <form
        className="rw-onb-cred"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(
            item.id,
            async () => {
              onSaved(
                await api.integrations.onboarding.saveCredential(
                  item.id,
                  value,
                  mirror && hasProject
                )
              );
              setValue("");
            },
            "Salvo."
          );
        }}
      >
        <strong>{item.label}</strong>
        <small>
          {item.hint} · <code>{item.secretName}</code>
        </small>
        <input
          type="password"
          autoComplete="new-password"
          aria-label={`Credencial ${item.label}`}
          placeholder={
            item.configured ? "Configurada · digite para substituir" : "Cole a credencial"
          }
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {hasProject && (
          <label className="rw-onb-mirror">
            <input
              type="checkbox"
              checked={mirror}
              onChange={(event) => setMirror(event.target.checked)}
            />
            Guardar também no Secret Manager
          </label>
        )}
        <Button type="submit" disabled={value.trim().length < 8 || Boolean(action.busy)}>
          Salvar
        </Button>
        <ActionFeedback action={action} />
      </form>
    </li>
  );
}

function CredentialsStep({
  state,
  onBack,
  onNext,
}: {
  state: OnboardingState;
  onBack: () => void;
  onNext: () => void;
}) {
  const { refresh } = useOnboarding();
  const action = useAction();
  const hasProject = Boolean(state.secretManager.project);
  return (
    <section className="rw-settings-card" aria-label="Credenciais">
      <div className="rw-card-heading">
        <h2>Credenciais de MCPs e serviços</h2>
        <p>Só o que for usar agora. O resto fica para depois em Contas e Modelos.</p>
      </div>
      {hasProject && (
        <div className="rw-onb-actions">
          <Button
            variant="primary"
            disabled={Boolean(action.busy)}
            onClick={() =>
              void action.run(
                "import",
                async () => {
                  const result = await api.integrations.onboarding.importAll();
                  await refresh(result.state);
                  action.setNote(
                    `${result.imported.length} importadas · ${result.missing.length} não encontradas${result.failed.length ? ` · ${result.failed.length} com erro` : ""}.`
                  );
                },
                ""
              )
            }
          >
            Importar do Secret Manager
          </Button>
        </div>
      )}
      <ActionFeedback action={action} />
      <ul className="rw-setup-list">
        {state.credentials.map((item) => (
          <CredentialRow
            key={item.id}
            item={item}
            hasProject={hasProject}
            onSaved={(next) => void refresh(next)}
          />
        ))}
      </ul>
      <div className="rw-onb-actions">
        <Button variant="subtle" onClick={onBack}>
          Voltar
        </Button>
        <Button variant="primary" onClick={onNext}>
          Continuar
        </Button>
      </div>
    </section>
  );
}

/** Começar: the guided first-run flow (secrets source → credentials → ready check). */
export function Onboarding({ onGoto }: { onGoto: (section: string) => void }) {
  const { query } = useOnboarding();
  const [step, setStep] = useState(0);
  const state = query.data;
  return (
    <div className="rw-onb">
      <ol className="rw-onb-steps" aria-label="Etapas do onboarding">
        {STEPS.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              aria-current={step === index ? "step" : undefined}
              className={step === index ? "selected" : index < step ? "done" : ""}
              onClick={() => setStep(index)}
            >
              <span>{index + 1}</span>
              {label}
            </button>
          </li>
        ))}
      </ol>
      {query.error && (
        <p className="rw-alert" role="alert">
          Não foi possível carregar o onboarding.
        </p>
      )}
      {state && step === 0 && <SecretsStep state={state} onNext={() => setStep(1)} />}
      {state && step === 1 && (
        <CredentialsStep state={state} onBack={() => setStep(0)} onNext={() => setStep(2)} />
      )}
      {step === 2 && (
        <>
          <SetupSection onGoto={onGoto} />
          <div className="rw-onb-actions">
            <Button variant="subtle" onClick={() => setStep(1)}>
              Voltar
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
