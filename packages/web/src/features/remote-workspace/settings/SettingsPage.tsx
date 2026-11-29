import { useState } from "react";
import { Icon } from "../Icon";
import type { ConnectResult } from "../McpConnections";
import type { useRemoteWorkspace } from "../useRemoteWorkspace";
import { AccountsSection } from "./AccountsSection";
import { AgentsSection } from "./AgentsSection";
import { InterfaceSection } from "./InterfaceSection";
import { McpMarketplace } from "./McpMarketplace";
import { McpSection } from "./McpSection";
import { ModelsSection } from "./ModelsSection";
import { ProjectsSection } from "./ProjectsSection";
import { SetupSection } from "./SetupSection";
import { normalizeSection, SETTINGS_SECTIONS } from "./sections";
import "./settings.css";

type Workspace = ReturnType<typeof useRemoteWorkspace>;

/** Settings split by action: a side list of what to do, one section at a time. */
export function SettingsPage({
  workspace,
  compact,
  setCompact,
  inspector,
  setInspector,
  onSource,
  initialSection,
  connectResult,
}: {
  initialSection?: string;
  connectResult?: ConnectResult | null;
  workspace: Workspace;
  compact: boolean;
  setCompact: (value: boolean) => void;
  inspector: boolean;
  setInspector: (value: boolean) => void;
  onSource: (source: "demo" | "server") => void;
}) {
  const [section, setSection] = useState(() =>
    normalizeSection(initialSection, Boolean(workspace.server))
  );
  const goto = (id: string) => setSection(normalizeSection(id, Boolean(workspace.server)));
  const current = SETTINGS_SECTIONS.find((item) => item.id === section);
  return (
    <div className="rw-settings-layout">
      <nav className="rw-settings-rail" aria-label="Seções de configurações">
        {SETTINGS_SECTIONS.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-current={section === item.id ? "page" : undefined}
            className={section === item.id ? "selected" : ""}
            onClick={() => setSection(item.id)}
          >
            <Icon name={item.icon} size={16} />
            <span>
              <strong>{item.label}</strong>
              <small>{item.hint}</small>
            </span>
          </button>
        ))}
      </nav>
      <div className="rw-settings-body">
        <h2 className="rw-settings-title">{current?.label}</h2>
        {section === "setup" && <SetupSection onGoto={goto} />}
        {section === "accounts" && <AccountsSection />}
        {section === "models" && <ModelsSection />}
        {section === "marketplace" && <McpMarketplace onGoto={goto} />}
        {section === "mcp" && <McpSection connectResult={connectResult} onGoto={goto} />}
        {section === "agents" && <AgentsSection workspace={workspace} />}
        {section === "projects" && <ProjectsSection workspace={workspace} />}
        {section === "interface" && (
          <InterfaceSection
            server={Boolean(workspace.server)}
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
