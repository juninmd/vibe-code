/** Interface: how the workspace is laid out. */
export function InterfaceSection({
  compact,
  setCompact,
  inspector,
  setInspector,
}: {
  compact: boolean;
  setCompact: (value: boolean) => void;
  inspector: boolean;
  setInspector: (value: boolean) => void;
}) {
  return (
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
  );
}
