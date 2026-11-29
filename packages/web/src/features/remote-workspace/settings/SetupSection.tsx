import { useQuery } from "@tanstack/react-query";
import { api } from "../../../api/client";
import { useServerSettings } from "./feedback";

export function SetupChecklist({
  github,
  llm,
  projects,
  onGoto,
}: {
  github: boolean | undefined;
  llm: boolean | undefined;
  projects: number | undefined;
  onGoto: (section: string) => void;
}) {
  const items: {
    done: boolean | undefined;
    title: string;
    hint: string;
    section: string;
    action: string;
  }[] = [
    {
      done: github,
      title: "Conectar o GitHub",
      hint: "Necessário para clonar repositórios privados, abrir PRs e liberar o MCP do GitHub.",
      section: "accounts",
      action: "Conectar",
    },
    {
      done: llm,
      title: "Adicionar uma chave de LLM",
      hint: "Anthropic, OpenAI, Gemini, OpenCode Go ou LiteLLM. Sem ela os agentes não executam.",
      section: "models",
      action: "Adicionar chave",
    },
    {
      done: projects === undefined ? undefined : projects > 0,
      title: "Adicionar um projeto",
      hint: "O repositório em que as sessões vão trabalhar, cada uma em um workspace isolado.",
      section: "projects",
      action: "Adicionar projeto",
    },
  ];
  return (
    <section className="rw-settings-card" aria-label="Primeiros passos">
      <div className="rw-card-heading">
        <h2>Primeiros passos</h2>
        <p>Três coisas deixam o ambiente pronto para uma sessão real.</p>
      </div>
      <ol className="rw-setup-list">
        {items.map((item) => (
          <li key={item.section} className={item.done ? "done" : ""}>
            <span
              className="rw-setup-state"
              role="img"
              aria-label={item.done ? "Concluído" : "Pendente"}
            >
              {item.done ? "✓" : "○"}
            </span>
            <span className="rw-setup-text">
              <strong>{item.title}</strong>
              <small>{item.done ? "Configurado." : item.hint}</small>
            </span>
            <button
              type="button"
              className={`rw-button ${item.done ? "" : "primary"}`}
              onClick={() => onGoto(item.section)}
            >
              {item.done ? "Ver" : item.action}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function SetupSection({ onGoto }: { onGoto: (section: string) => void }) {
  const { query } = useServerSettings();
  const repos = useQuery({
    queryKey: ["prototype-connected-repos"],
    queryFn: api.repos.list,
    retry: false,
  });
  const keys = query.data;
  return (
    <SetupChecklist
      github={keys?.github.tokenSet}
      llm={
        keys
          ? Boolean(
              keys.apiKeys.anthropic.tokenSet ||
                keys.apiKeys.openai.tokenSet ||
                keys.apiKeys.gemini.tokenSet ||
                keys.opencodeGo?.tokenSet ||
                keys.litellm?.apiKeySet
            )
          : undefined
      }
      projects={repos.data?.length}
      onGoto={onGoto}
    />
  );
}
