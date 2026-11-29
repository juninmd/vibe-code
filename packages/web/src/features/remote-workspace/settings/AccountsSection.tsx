import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { ActionFeedback, useServerSettings } from "./feedback";

/** Contas: the GitHub credential used to clone, push and open pull requests. */
export function AccountsSection() {
  const { query, action, save } = useServerSettings();
  const [token, setToken] = useState("");
  return (
    <>
      <ActionFeedback action={action} error={query.error} />
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <span className="rw-resource-type">CONEXÃO DO SERVIDOR</span>
          <h2>GitHub</h2>
          <p>
            {query.data?.github.tokenSet
              ? `Credencial configurada${query.data.github.username ? ` · @${query.data.github.username}` : ""}`
              : "Configure o acesso para repositórios privados, clones e pull requests."}
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save({ githubToken: token }, () => setToken(""));
          }}
        >
          <label>
            Token de acesso
            <input
              type="password"
              autoComplete="new-password"
              aria-label="Token de acesso ao GitHub"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={
                query.data?.github.tokenSet
                  ? "Token configurado · digite para substituir"
                  : "Cole um token com acesso aos repositórios desejados"
              }
            />
          </label>
          <p className="rw-section-note">
            O token é enviado ao servidor. O valor existente não é preenchido nem salvo no
            armazenamento do navegador.
          </p>
          <div className="rw-form-actions">
            <Button
              type="submit"
              variant="primary"
              loading={action.busy === "save"}
              disabled={!!action.busy || !token.trim() || !query.data}
            >
              Salvar acesso ao GitHub
            </Button>
            <Button
              loading={action.busy === "test"}
              disabled={!!action.busy || !query.data?.github.tokenSet}
              onClick={() =>
                void action.run(
                  "test",
                  async () => {
                    const result = await api.settings.testConnection("github");
                    if (!result.ok) throw new Error(result.error ?? "Falha na conexão com GitHub.");
                    await query.refetch();
                  },
                  "Conexão com GitHub validada."
                )
              }
            >
              Testar conexão
            </Button>
          </div>
        </form>
      </section>
    </>
  );
}
