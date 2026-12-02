import type { UpdateSettingsRequest } from "@vibe-code/shared";
import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { CustomProvidersSettings } from "../CustomProvidersSettings";
import { ActionFeedback, useServerSettings } from "./feedback";
import { OpenCodeDoctor } from "./OpenCodeDoctor";

const PROVIDER_LABELS = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  gemini: "Google Gemini",
} as const;

function CredentialStatus({ configured }: { configured?: boolean }) {
  if (!configured) return null;
  return (
    <span className="rw-credential-badge">
      <span className="rw-status-dot waiting" aria-hidden="true" />
      Configurada
    </span>
  );
}

/** Modelos: API keys, OpenCode Go, an OpenAI-compatible gateway and custom providers. */
export function ModelsSection() {
  const { query, action, save } = useServerSettings();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [goKey, setGoKey] = useState("");
  const [litellmUrl, setLitellmUrl] = useState<string | null>(null);
  const [litellmEnabled, setLitellmEnabled] = useState<boolean | null>(null);
  const [litellmKey, setLitellmKey] = useState("");
  const [litellmModels, setLitellmModels] = useState<string | null>(null);
  const [litellmTest, setLitellmTest] = useState<string | null>(null);
  return (
    <>
      <ActionFeedback action={action} error={query.error} />

      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Chaves de LLM</h2>
          <p>
            Chaves que os agentes usam para falar com os modelos. Preencha só a que quiser trocar ou
            adicionar; as outras ficam como estão.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            const data: UpdateSettingsRequest = {};
            if (keys.anthropic) data.anthropicApiKey = keys.anthropic;
            if (keys.openai) data.openaiApiKey = keys.openai;
            if (keys.gemini) data.geminiApiKey = keys.gemini;
            void save(data, () => setKeys({}));
          }}
        >
          {(["anthropic", "openai", "gemini"] as const).map((provider) => (
            <label key={provider}>
              <span className="rw-field-label">
                <span>{PROVIDER_LABELS[provider]}</span>
                <CredentialStatus configured={query.data?.apiKeys[provider].tokenSet} />
              </span>
              <input
                aria-label={`Chave ${provider}`}
                type="password"
                autoComplete="new-password"
                value={keys[provider] ?? ""}
                placeholder={
                  query.data?.apiKeys[provider].tokenSet
                    ? "Configurada · digite para substituir"
                    : "Não configurada"
                }
                onChange={(event) => setKeys({ ...keys, [provider]: event.target.value })}
              />
            </label>
          ))}
          <Button
            type="submit"
            variant="primary"
            loading={action.busy === "save"}
            disabled={!!action.busy || !Object.values(keys).some(Boolean) || !query.data}
          >
            Salvar chaves
          </Button>
        </form>
      </section>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>OpenCode Go</h2>
          <p>
            Assinatura do OpenCode. Os modelos aparecem como <code>opencode-go/…</code>. Sem chave
            aqui, vale o <code>opencode auth login</code> feito no servidor.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save({ opencodeGoApiKey: goKey }, () => setGoKey(""));
          }}
        >
          <label>
            <span className="rw-field-label">
              <span>Chave OpenCode Go</span>
              <CredentialStatus configured={query.data?.opencodeGo?.tokenSet} />
            </span>
            <input
              aria-label="Chave OpenCode Go"
              type="password"
              autoComplete="new-password"
              value={goKey}
              placeholder={
                query.data?.opencodeGo?.tokenSet
                  ? "Configurada · digite para substituir"
                  : "Não configurada"
              }
              onChange={(event) => setGoKey(event.target.value)}
            />
          </label>
          <span className="rw-pr-actions">
            <Button
              type="submit"
              variant="primary"
              loading={action.busy === "save"}
              disabled={!!action.busy || !goKey || !query.data}
            >
              Salvar chave
            </Button>
            {query.data?.opencodeGo?.tokenSet && (
              <Button
                loading={action.busy === "remove"}
                disabled={!!action.busy}
                onClick={() => void save({ opencodeGoApiKey: "" })}
              >
                Remover
              </Button>
            )}
          </span>
        </form>
      </section>
      <OpenCodeDoctor />
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>LiteLLM (OpenAI-compatible)</h2>
          <p>
            Qualquer gateway compatível com OpenAI. Os modelos aparecem como <code>litellm/…</code>{" "}
            no seletor do OpenCode.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            const data: UpdateSettingsRequest = {
              litellmBaseUrl: litellmUrl ?? query.data?.litellm.baseUrl,
              litellmEnabled: litellmEnabled ?? query.data?.litellm.enabled,
            };
            if (litellmKey) data.litellmApiKey = litellmKey;
            if (litellmModels !== null) data.litellmModels = litellmModels;
            void save(data, () => {
              setLitellmKey("");
              setLitellmModels(null);
              setLitellmTest(null);
            });
          }}
        >
          <label>
            URL do gateway
            <input
              type="url"
              aria-label="URL LiteLLM"
              value={litellmUrl ?? query.data?.litellm.baseUrl ?? ""}
              onChange={(event) => setLitellmUrl(event.target.value)}
            />
          </label>
          <label>
            <span className="rw-field-label">
              <span>Chave da API</span>
              <CredentialStatus configured={query.data?.litellm?.apiKeySet} />
            </span>
            <input
              type="password"
              aria-label="Chave LiteLLM"
              autoComplete="new-password"
              value={litellmKey}
              placeholder={
                query.data?.litellm.apiKeySet
                  ? "Configurada · digite para substituir"
                  : "sk-… (ou LITELLM_API_KEY no servidor)"
              }
              onChange={(event) => setLitellmKey(event.target.value)}
            />
          </label>
          <label>
            Modelos fixos (opcional)
            <input
              aria-label="Modelos LiteLLM"
              placeholder="gpt-4o, claude-sonnet… (além de /v1/models)"
              value={litellmModels ?? (query.data?.litellm.models ?? []).join(", ")}
              onChange={(event) => setLitellmModels(event.target.value)}
            />
          </label>
          <label className="rw-setting-toggle">
            <span>Usar gateway</span>
            <input
              type="checkbox"
              checked={litellmEnabled ?? query.data?.litellm.enabled ?? false}
              onChange={(event) => setLitellmEnabled(event.target.checked)}
            />
          </label>
          <span className="rw-pr-actions">
            <Button
              type="submit"
              loading={action.busy === "save"}
              disabled={!!action.busy || !query.data}
            >
              Salvar gateway
            </Button>
            <Button
              loading={action.busy === "litellm-test"}
              disabled={!!action.busy}
              onClick={() =>
                void action.run(
                  "litellm-test",
                  async () => {
                    const result = await api.settings.litellmHealth();
                    setLitellmTest(
                      result.ok
                        ? `Conectado · ${result.models?.length ?? 0} modelos`
                        : "Sem resposta do gateway"
                    );
                  },
                  "Teste concluído."
                )
              }
            >
              Testar conexão
            </Button>
            {litellmTest && <small role="status">{litellmTest}</small>}
          </span>
        </form>
      </section>
      <CustomProvidersSettings />
    </>
  );
}
