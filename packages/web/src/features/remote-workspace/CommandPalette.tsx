// Inspired by T3 Code CommandPaletteContent
import { CommandPalette as SonidoCommandPalette } from "@juninmd/sonido";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Kbd } from "../../ui/Kbd";
import { type Command, filterCommands, formatShortcut } from "./commands";
import "./workspace-diff-sidebar.css";

/**
 * The palette itself is Sonido's: search box, groups, arrow keys and `aria-activedescendant`.
 * The app keeps its command registry, so `filterCommands` still decides what a query finds,
 * and portals a compact keyboard legend into the palette dialog footer.
 */
export function CommandPalette({
  commands,
  onClose,
}: {
  commands: Command[];
  onClose: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [dialogEl, setDialogEl] = useState<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = hostRef.current?.querySelector<HTMLDialogElement>("dialog.sn-palette") ?? null;
    setDialogEl(dialog);
  }, []);

  const legend = (
    <section className="rw-palette-legend" aria-label="Atalhos da paleta">
      <span className="rw-palette-legend-item">
        <Kbd>↑↓</Kbd> navegar
      </span>
      <span className="rw-palette-legend-item">
        <Kbd>Enter</Kbd> abrir
      </span>
      <span className="rw-palette-legend-item">
        <Kbd>&gt;</Kbd> ações
      </span>
      <span className="rw-palette-legend-item">
        <Kbd>Esc</Kbd> fechar
      </span>
    </section>
  );

  return (
    <div ref={hostRef} style={{ display: "contents" }}>
      <SonidoCommandPalette
        open
        onClose={onClose}
        label="Buscar comandos e sessões"
        placeholder="Buscar comandos e sessões."
        emptyText={(query) => `Nada encontrado para "${query}".`}
        commands={(query) =>
          filterCommands(commands, query).map((command) => ({
            id: command.id,
            label: command.title,
            group: command.section,
            hint: command.shortcut ? formatShortcut(command.shortcut) : undefined,
            keywords: command.keywords,
            run: command.run,
          }))
        }
      />
      {dialogEl ? createPortal(legend, dialogEl) : null}
    </div>
  );
}

export function ShortcutList({ items }: { items: [string, string][] }) {
  return (
    <dl className="rw-shortcut-list">
      {items.map(([label, shortcut]) => (
        <div key={shortcut}>
          <dt>{label}</dt>
          <dd>
            <Kbd>{formatShortcut(shortcut)}</Kbd>
          </dd>
        </div>
      ))}
    </dl>
  );
}
