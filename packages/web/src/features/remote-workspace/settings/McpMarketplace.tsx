import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { McpCatalogCategory, McpCatalogEntry } from "@vibe-code/shared";
import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { MCP_LABELS, useMcpConnections } from "../McpConnections";
import { ActionFeedback, useAction } from "./feedback";

const CATEGORIES: Record<McpCatalogCategory, string> = {
  dev: "Dev",
  dados: "Dados",
  web: "Web",
  produtividade: "Produtividade",
  raciocinio: "Raciocínio",
};
const DEFAULT_PURPOSE: Record<string, string> = {
  github: "Issues, PRs e código do GitHub.",
  gitlab: "Merge requests e pipelines do GitLab.",
  playwright: "Navegador para testar telas e tirar prints.",
  context7: "Documentação atualizada das bibliotecas.",
};

function InstallForm({
  entry,
  busy,
  onInstall,
  onCancel,
}: {
  entry: McpCatalogEntry;
  busy: boolean;
  onInstall: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const missing = entry.fields.some((field) => field.required && !values[field.key]?.trim());
  return (
    <form
      className="rw-settings-form rw-market-form"
      aria-label={`Instalar ${entry.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        onInstall(values);
      }}
    >
      {entry.fields.map((field) => (
        <label key={field.key}>
          <span>
            {field.label}
            {!field.required && <small> (opcional)</small>}
          </span>
          <input
            type={field.secret ? "password" : "text"}
            autoComplete={field.secret ? "new-password" : "off"}
            spellCheck={false}
            required={field.required}
            placeholder={field.placeholder}
            value={values[field.key] ?? ""}
            onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
          />
          {field.hint && <small>{field.hint}</small>}
        </label>
      ))}
      <span className="rw-pr-actions">
        <Button type="submit" variant="primary" loading={busy} disabled={busy || missing}>
          Instalar
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
      </span>
    </form>
  );
}

/** Marketplace: popular MCP servers, pinned on the server and installed in one click. */
export function McpMarketplace({ onGoto }: { onGoto: (section: string) => void }) {
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: ["mcp-catalog"],
    queryFn: api.integrations.catalog,
    retry: false,
  });
  const defaults = useMcpConnections();
  const action = useAction();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<McpCatalogCategory | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  const term = search.trim().toLowerCase();
  const entries = (catalog.data ?? []).filter(
    (entry) =>
      (category === "all" || entry.category === category) &&
      (!term || `${entry.name} ${entry.description}`.toLowerCase().includes(term))
  );
  const shownDefaults =
    category === "all" || category === "dev"
      ? (defaults.data ?? []).filter(
          (item) => !term || MCP_LABELS[item.id].toLowerCase().includes(term)
        )
      : [];
  const settle = (entry: McpCatalogEntry, work: () => Promise<McpCatalogEntry[]>, done: string) =>
    action.run(
      entry.id,
      async () => {
        queryClient.setQueryData(["mcp-catalog"], await work());
        setOpen(null);
      },
      done
    );
  const install = (entry: McpCatalogEntry, values: Record<string, string> = {}) =>
    settle(
      entry,
      () => api.integrations.install(entry.id, values),
      `${entry.name} instalado. Vale a partir do próximo turno.`
    );

  return (
    <section className="rw-settings-card" aria-labelledby="rw-market-title">
      <div className="rw-card-heading">
        <h2 id="rw-market-title">Servidores populares</h2>
        <p>
          Os servidores MCP mais usados, com versão fixada. Instale com um clique e os agentes
          passam a usá-los no próximo turno.
        </p>
      </div>
      <div className="rw-market-filters">
        <input
          type="search"
          aria-label="Buscar servidor MCP"
          placeholder="Buscar servidor…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <fieldset className="rw-market-chips" aria-label="Categoria">
          {(["all", ...Object.keys(CATEGORIES)] as const).map((id) => (
            <button
              type="button"
              key={id}
              aria-pressed={category === id}
              onClick={() => setCategory(id as McpCatalogCategory | "all")}
            >
              {id === "all" ? "Todos" : CATEGORIES[id as McpCatalogCategory]}
            </button>
          ))}
        </fieldset>
      </div>
      <ActionFeedback action={action} error={catalog.error} />
      <ul className="rw-market-grid">
        {entries.map((entry) => (
          <li key={entry.id} className="rw-market-card" data-mcp-entry={entry.id}>
            <div className="rw-market-head">
              <strong>{entry.name}</strong>
              <span className="rw-market-tag">{CATEGORIES[entry.category]}</span>
            </div>
            <p>{entry.description}</p>
            <code className="rw-market-pkg">{entry.package}</code>
            {open === entry.id ? (
              <InstallForm
                entry={entry}
                busy={action.busy === entry.id}
                onInstall={(values) => void install(entry, values)}
                onCancel={() => setOpen(null)}
              />
            ) : (
              <div className="rw-market-foot">
                {entry.installed ? (
                  <>
                    <small className="rw-market-installed">✓ Instalado</small>
                    <Button
                      loading={action.busy === entry.id}
                      disabled={!!action.busy}
                      onClick={() =>
                        void settle(
                          entry,
                          () => api.integrations.uninstall(entry.id),
                          `${entry.name} removido.`
                        )
                      }
                    >
                      Remover
                    </Button>
                  </>
                ) : (
                  <>
                    <a href={entry.homepage} target="_blank" rel="noreferrer noopener">
                      Docs
                    </a>
                    <Button
                      variant="primary"
                      aria-label={`Instalar ${entry.name}`}
                      loading={action.busy === entry.id}
                      disabled={!!action.busy}
                      onClick={() =>
                        entry.fields.length ? setOpen(entry.id) : void install(entry)
                      }
                    >
                      Instalar
                    </Button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
        {shownDefaults.map((item) => (
          <li key={item.id} className="rw-market-card" data-mcp-default={item.id}>
            <div className="rw-market-head">
              <strong>{MCP_LABELS[item.id]}</strong>
              <span className="rw-market-tag">Padrão</span>
            </div>
            <p>{DEFAULT_PURPOSE[item.id]}</p>
            <div className="rw-market-foot">
              <small>
                {!item.enabled
                  ? "Desligado"
                  : item.connected || item.authless
                    ? "Incluído em toda sessão"
                    : "Falta autenticar"}
              </small>
              <Button onClick={() => onGoto("mcp")}>Gerenciar</Button>
            </div>
          </li>
        ))}
      </ul>
      {catalog.data && !entries.length && !shownDefaults.length && (
        <p className="rw-section-note">Nenhum servidor encontrado.</p>
      )}
    </section>
  );
}
