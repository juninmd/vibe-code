import { useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { type ConnectResult, McpConnections } from "../McpConnections";
import { ActionFeedback, useServerSettings } from "./feedback";

/** MCP: sign-in for the default servers and the raw `mcp_servers` map for anything else. */
export function McpSection({
  connectResult,
  onGoto,
}: {
  connectResult?: ConnectResult | null;
  onGoto: (section: string) => void;
}) {
  const { query, action } = useServerSettings();
  const [mcp, setMcp] = useState<string | null>(null);
  return (
    <>
      <ActionFeedback action={action} error={query.error} />
      <McpConnections connectResult={connectResult} onOpenGitHub={() => onGoto("accounts")} />
      <details className="rw-settings-card rw-settings-advanced">
        <summary>Avançado: editar o JSON dos servidores MCP</summary>
        <div className="rw-card-heading">
          <h2>Servidores MCP</h2>
          <p>
            Edite o mapa de servidores do harness. Os valores mascarados são preservados ao salvar.
          </p>
        </div>
        <form
          className="rw-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              "mcp",
              async () => {
                const parsed: unknown = JSON.parse(mcp ?? "{}");
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
                  throw new Error("Informe um objeto JSON com os servidores MCP.");
                await api.settings.update({ mcpServers: parsed as Record<string, unknown> });
                setMcp(null);
                await query.refetch();
              },
              "Servidores MCP salvos."
            );
          }}
        >
          <label>
            Configuração JSON
            <textarea
              aria-label="Configuração MCP"
              spellCheck={false}
              rows={12}
              value={mcp ?? JSON.stringify(query.data?.mcpServers ?? {}, null, 2)}
              onChange={(event) => setMcp(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            loading={action.busy === "save"}
            disabled={!!action.busy || mcp === null || !query.data}
          >
            Salvar MCP
          </Button>
        </form>
      </details>
    </>
  );
}
