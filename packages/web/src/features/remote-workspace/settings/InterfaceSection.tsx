/** Interface: where sessions come from and how the workspace is laid out. */
export function InterfaceSection({
  server,
  compact,
  setCompact,
  inspector,
  setInspector,
  onSource,
}: {
  server: boolean;
  compact: boolean;
  setCompact: (value: boolean) => void;
  inspector: boolean;
  setInspector: (value: boolean) => void;
  onSource: (source: "demo" | "server") => void;
}) {
  return (
    <>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Origem das sessões</h2>
          <p>Escolha entre a demonstração e o ambiente conectado.</p>
        </div>
        <fieldset className="rw-source-options">
          <legend className="rw-sr-only">Origem das sessões</legend>
          <label className={`rw-source-option ${!server ? "selected" : ""}`}>
            <input
              type="radio"
              name="rw-session-source"
              checked={!server}
              onChange={() => onSource("demo")}
            />
            <span>
              <strong>Demonstração interativa</strong>
              <small>Conversas e comandos simulados.</small>
            </span>
          </label>
          <label className={`rw-source-option ${server ? "selected" : ""}`}>
            <input
              type="radio"
              name="rw-session-source"
              checked={server}
              onChange={() => onSource("server")}
            />
            <span>
              <strong>Consultar servidor</strong>
              <small>Sessões reais e terminal do harness. Inicie execuções pelo terminal.</small>
            </span>
          </label>
        </fieldset>
      </section>
      <section className="rw-settings-card">
        <div className="rw-card-heading">
          <h2>Área de trabalho</h2>
        </div>
        <label className="rw-setting-toggle">
          <span>Interface compacta</span>
          <input
            type="checkbox"
            checked={compact}
            onChange={(event) => setCompact(event.target.checked)}
          />
        </label>
        <label className="rw-setting-toggle">
          <span>Painel de contexto</span>
          <input
            type="checkbox"
            checked={inspector}
            onChange={(event) => setInspector(event.target.checked)}
          />
        </label>
      </section>
    </>
  );
}
