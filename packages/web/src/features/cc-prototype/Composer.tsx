import { useId, useState } from "react";
import { Icon } from "../remote-workspace/Icon";
import { branches, environments, models, repos } from "./data";

type IconName = Parameters<typeof Icon>[0]["name"];

function Picker({
  label,
  icon,
  options,
  value,
  onChange,
  searchable = false,
}: {
  label: string;
  icon?: IconName;
  options: string[];
  value: string;
  onChange: (v: string) => void;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listId = useId();
  const shown = options.filter((o) => o.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="pc-picker">
      <button
        type="button"
        className="pc-chip"
        aria-label={`${label}: ${value}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        {icon ? <Icon name={icon} size={13} /> : null}
        {value}
      </button>
      {open ? (
        <div className="pc-popover" id={listId}>
          {searchable ? (
            <label className="pc-search pc-popover-search">
              <Icon name="search" size={13} />
              <input
                // biome-ignore lint/a11y/noAutofocus: the popover exists to search.
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Pesquisar ${label.toLowerCase()}…`}
                aria-label={`Pesquisar ${label.toLowerCase()}`}
              />
            </label>
          ) : null}
          <ul aria-label={label}>
            {shown.map((o) => (
              <li key={o}>
                <button
                  type="button"
                  className="pc-option"
                  aria-pressed={o === value}
                  onClick={() => {
                    onChange(o);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  {o}
                  {o === value ? <Icon name="check" size={13} /> : null}
                </button>
              </li>
            ))}
            {shown.length === 0 ? <li className="pc-empty">Nada encontrado</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function Composer({
  placeholder,
  withContext = false,
  onSend,
}: {
  placeholder: string;
  withContext?: boolean;
  onSend?: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [env, setEnv] = useState(environments[0]);
  const [repo, setRepo] = useState(repos[0]);
  const [branch, setBranch] = useState(branches[0]);
  const [model, setModel] = useState(models[0]);
  const send = () => {
    if (!text.trim()) return;
    onSend?.(text.trim());
    setText("");
  };
  return (
    <form
      className="pc-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="pc-composer-box">
        <button type="button" className="pc-icon-btn" aria-label="Anexar">
          <Icon name="plus" size={16} />
        </button>
        <textarea
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label="Mensagem"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="submit" className="pc-send" aria-label="Enviar" disabled={!text.trim()}>
          <Icon name="arrow" size={15} />
        </button>
      </div>
      <div className="pc-composer-bar">
        {withContext ? (
          <>
            <Picker
              label="Ambiente"
              icon="cloud"
              options={environments}
              value={env}
              onChange={setEnv}
            />
            <Picker
              label="Repositório"
              icon="folder"
              options={repos}
              value={repo}
              onChange={setRepo}
              searchable
            />
            <Picker
              label="Branch"
              icon="branch"
              options={branches}
              value={branch}
              onChange={setBranch}
              searchable
            />
          </>
        ) : (
          <span className="pc-muted">Automático</span>
        )}
        <span className="pc-spacer" />
        <Picker label="Modelo" options={models} value={model} onChange={setModel} />
        <span className="pc-muted pc-hide-xs">Alto</span>
      </div>
    </form>
  );
}
