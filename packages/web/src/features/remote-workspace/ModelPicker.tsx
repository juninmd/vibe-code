// Inspired by T3 Code ProviderModelPicker, ComposerModelEffort, and ModelListRow
import type { HarnessModel } from "@vibe-code/shared";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Spinner } from "../../ui/Spinner";
import {
  EffortGlyph,
  formatEffortLabel,
  orderEffortLevels,
  resolveEffortGlyph,
} from "./composer/EffortGlyph";
import { useFavoriteModels } from "./composer/modelFavorites";
import { Icon } from "./Icon";
import "./composer/composer-polish.css";

/** Providers people pick from most often; the rest follows alphabetically. */
const PROVIDER_ORDER = ["opencode-go", "opencode", "litellm"];

export function modelProvider(id: string): string {
  const separator = id.indexOf("/");
  return separator === -1 ? id : id.slice(0, separator);
}

/**
 * What a provider costs, in the words the picker shows. OpenCode Go is the
 * subscription (`opencode-go/*`); Zen `opencode/*` models without a `-free`
 * suffix bill pay-as-you-go credits, which is the trap that makes a turn fail
 * with "Insufficient balance" right after the model is chosen.
 */
export function providerNote(provider: string): string | null {
  if (provider === "opencode-go") return "assinatura";
  if (provider === "opencode") return "zen";
  if (provider === "litellm") return "gateway";
  return null;
}

export function modelNote(id: string): string | null {
  const provider = modelProvider(id);
  if (provider === "opencode-go") return "assinatura";
  if (provider === "opencode") return id.endsWith("-free") ? "grátis" : "créditos";
  return null;
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Token search over the full model id and its display name: "go glm" finds
 * `opencode-go/glm-5.3`, and accents do not get in the way.
 */
export function filterModels(models: HarnessModel[], query: string): HarnessModel[] {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return models;
  return models.filter((model) => {
    const haystack = normalize(`${model.id} ${model.name}`);
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Groups by provider, with the first-party providers on top and models in CLI order. */
export function groupModels(models: HarnessModel[]): Array<[string, HarnessModel[]]> {
  const groups = new Map<string, HarnessModel[]>();
  for (const model of models) {
    const provider = modelProvider(model.id);
    const bucket = groups.get(provider);
    if (bucket) bucket.push(model);
    else groups.set(provider, [model]);
  }
  const rank = (provider: string) => {
    const index = PROVIDER_ORDER.indexOf(provider);
    return index === -1 ? PROVIDER_ORDER.length : index;
  };
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, "en"));
}

type Entry = { kind: "default" } | { kind: "model"; model: HarnessModel };

export interface ModelPickerProps {
  value: string;
  models: HarnessModel[];
  onChange: (value: string) => void;
  /** Label of the empty value, which asks the harness for its default model. */
  defaultLabel: string;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  /** The catalog request is in flight. */
  loading?: boolean;
  /** A manual refresh is in flight. */
  refreshing?: boolean;
  onRefresh?: () => void;
  placement?: "up" | "down";
  /** Anchor the popover to the right edge, for controls near the end of a row. */
  align?: "start" | "end";
  /** Fills the parent width, for settings forms. */
  wide?: boolean;
  /** Suffix for a saved model the current catalog no longer lists. */
  unavailableSuffix?: string;
  /** Active reasoning effort level for the selected model (empty = default). */
  effort?: string;
  /** Available reasoning effort levels for the selected model. */
  efforts?: readonly string[];
  /** Enables the docked right-hand Effort column inside the model popover. */
  onEffortChange?: (effort: string) => void;
  /** Disables changing effort (e.g. mid-session when effort is fixed). */
  effortDisabled?: boolean;
}

function StarSvg({ filled }: { filled: boolean }) {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z" />
    </svg>
  );
}

function moveBetweenEffortRows(event: KeyboardEvent<HTMLElement>, onClose: () => void) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    return;
  }
  const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
  if (
    !arrow &&
    (event.key.length !== 1 ||
      event.key.trim() === "" ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey)
  ) {
    return;
  }
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-effort-row]:not(:disabled)")
  );
  if (rows.length === 0) return;
  const index = rows.findIndex((row) => row === document.activeElement);
  const next = arrow
    ? rows[Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]
    : [...rows.slice(index + 1), ...rows.slice(0, index + 1)].find((row) =>
        row.dataset.effortLevel?.toLowerCase().startsWith(event.key.toLowerCase())
      );
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
  next.scrollIntoView?.({ block: "nearest" });
}

/**
 * Searchable model selector. Replaces the native `<select>` with a combobox
 * that filters as you type, pins favorites at the top, and optionally docks a
 * reasoning-effort column beside the model list.
 */
export function ModelPicker({
  value,
  models,
  onChange,
  defaultLabel,
  ariaLabel,
  title,
  disabled = false,
  loading = false,
  refreshing = false,
  onRefresh,
  placement = "up",
  align = "start",
  wide = false,
  unavailableSuffix = " (indisponível agora)",
  effort,
  efforts,
  onEffortChange,
  effortDisabled = false,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const effortColRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;
  const { favorites, favoriteSet, isFavorite, toggleFavorite } = useFavoriteModels();

  const current = models.find((model) => model.id === value);
  const label = value === "" ? defaultLabel : (current?.id ?? `${value}${unavailableSuffix}`);
  const filtered = useMemo(() => filterModels(models, query), [models, query]);

  const favoriteModels = useMemo(() => {
    const byId = new Map(filtered.map((model) => [model.id, model]));
    const pinned: HarnessModel[] = [];
    for (const id of favorites) {
      const model = byId.get(id);
      if (model) pinned.push(model);
    }
    return pinned;
  }, [filtered, favorites]);

  const remainingModels = useMemo(
    () => filtered.filter((model) => !favoriteSet.has(model.id)),
    [filtered, favoriteSet]
  );

  const groups = useMemo(() => groupModels(remainingModels), [remainingModels]);

  const entries = useMemo<Entry[]>(
    () => [
      { kind: "default" },
      ...favoriteModels.map((model) => ({ kind: "model" as const, model })),
      ...groups.flatMap(([, items]) => items.map((model) => ({ kind: "model" as const, model }))),
    ],
    [favoriteModels, groups]
  );

  const indexById = useMemo(() => {
    const map = new Map<string, number>();
    entries.forEach((entry, idx) => {
      if (entry.kind === "model") map.set(entry.model.id, idx);
    });
    return map;
  }, [entries]);

  const effectiveEfforts = useMemo(
    () => orderEffortLevels(efforts ?? current?.efforts ?? []),
    [efforts, current?.efforts]
  );
  const showEffortColumn = onEffortChange !== undefined && effectiveEfforts.length > 0;
  const triggerGlyph = useMemo(
    () => resolveEffortGlyph(effectiveEfforts, effort),
    [effectiveEfforts, effort]
  );

  const focusEffortColumn = useCallback(() => {
    const column = effortColRef.current;
    if (!column) return;
    const target =
      column.querySelector<HTMLButtonElement>(
        '[data-effort-row][aria-checked="true"]:not(:disabled)'
      ) ?? column.querySelector<HTMLButtonElement>("[data-effort-row]:not(:disabled)");
    target?.focus();
    target?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const show = () => {
    setQuery("");
    setActive(0);
    setOpen(true);
  };
  const close = useCallback((focusTrigger = true) => {
    setOpen(false);
    setQuery("");
    if (focusTrigger) triggerRef.current?.focus();
  }, []);
  const select = (next: string) => {
    const picked = models.find((model) => model.id === next);
    const shouldFocusEffort =
      onEffortChange !== undefined &&
      !effortDisabled &&
      next !== "" &&
      (picked?.efforts.length ?? 0) > 0;
    if (next !== value) onChange(next);
    if (shouldFocusEffort) {
      window.requestAnimationFrame(() => focusEffortColumn());
      return;
    }
    close();
  };

  // Focus the search field as soon as the popover opens.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Clicking anywhere else dismisses the popover.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  // Keep the keyboard cursor visible while arrowing through a long list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll follows the active row.
  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = entries.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (index >= last ? 0 : index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (index <= 0 ? last : index - 1));
    } else if (event.key === "ArrowRight" && showEffortColumn && !effortDisabled) {
      if (event.currentTarget.selectionStart === event.currentTarget.value.length) {
        event.preventDefault();
        focusEffortColumn();
      }
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(last);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries[active];
      if (entry?.kind === "default") select("");
      else if (entry?.kind === "model") select(entry.model.id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab" && !showEffortColumn) {
      close(false);
    }
  };

  const renderModelRow = (model: HarnessModel) => {
    const index = indexById.get(model.id) ?? -1;
    const favorite = isFavorite(model.id);
    return (
      <div key={model.id} className={`rw-model-row${active === index ? " is-active" : ""}`}>
        <button
          type="button"
          id={optionId(index)}
          role="option"
          aria-selected={value === model.id}
          className={`rw-model-option${active === index ? " is-active" : ""}${value === model.id ? " is-selected" : ""}`}
          onMouseEnter={() => setActive(index)}
          onClick={() => select(model.id)}
        >
          <span className="rw-model-option-id">{model.name}</span>
          {model.efforts.length > 0 && <small>{model.efforts.join(", ")}</small>}
          {modelNote(model.id) && <small>{modelNote(model.id)}</small>}
        </button>
        <button
          type="button"
          className={`rw-model-star${favorite ? " is-favorite" : ""}`}
          aria-pressed={favorite}
          aria-label={
            favorite
              ? `Remover ${model.name} dos favoritos`
              : `Adicionar ${model.name} aos favoritos`
          }
          title={favorite ? "Remover dos favoritos" : "Fixar nos favoritos"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            toggleFavorite(model.id);
          }}
        >
          <StarSvg filled={favorite} />
        </button>
      </div>
    );
  };

  return (
    <div
      className={`rw-model-picker${wide ? " is-wide" : ""}${open ? " is-open" : ""}`}
      ref={rootRef}
    >
      <button
        type="button"
        ref={triggerRef}
        className="rw-model-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          triggerGlyph ? `${title ?? label} · Effort: ${triggerGlyph.label}` : (title ?? label)
        }
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            show();
          }
        }}
      >
        <span className="rw-model-trigger-label">{label}</span>
        {triggerGlyph && (
          <span className="rw-model-trigger-effort">
            <span className="rw-sr-only">Effort: {triggerGlyph.label}</span>
            {triggerGlyph.special ? (
              <span>{triggerGlyph.special}</span>
            ) : (
              <EffortGlyph count={triggerGlyph.count} filled={triggerGlyph.filled} size="sm" />
            )}
          </span>
        )}
        <Icon name="chevron" size={10} />
      </button>
      {open && (
        <div
          className={`rw-model-popover is-${placement} is-${align}${showEffortColumn ? " is-docked" : ""}`}
        >
          <div className="rw-model-columns">
            <div className="rw-model-main">
              <div className="rw-model-search">
                <Icon name="search" size={13} />
                <input
                  ref={inputRef}
                  aria-label={`Pesquisar ${ariaLabel.toLowerCase()}`}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={optionId(active)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Digite para filtrar modelos…"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKeyDown}
                />
                {loading || refreshing ? (
                  <Spinner size={11} />
                ) : query ? (
                  <button
                    type="button"
                    className="rw-model-clear"
                    aria-label="Limpar busca"
                    onClick={() => {
                      setQuery("");
                      setActive(0);
                      inputRef.current?.focus();
                    }}
                  >
                    <Icon name="close" size={11} />
                  </button>
                ) : null}
              </div>
              <div id={listId} role="listbox" aria-label={ariaLabel} className="rw-model-list">
                <div>
                  <button
                    type="button"
                    id={optionId(0)}
                    role="option"
                    aria-selected={value === ""}
                    className={`rw-model-option${active === 0 ? " is-active" : ""}${value === "" ? " is-selected" : ""}`}
                    onMouseEnter={() => setActive(0)}
                    onClick={() => select("")}
                  >
                    <span className="rw-model-option-id">{defaultLabel}</span>
                  </button>
                </div>
                {favoriteModels.length > 0 && (
                  <div>
                    <div className="rw-model-group-label">Favoritos</div>
                    <div role="group" aria-label="Favoritos">
                      {favoriteModels.map(renderModelRow)}
                    </div>
                  </div>
                )}
                {groups.map(([provider, items]) => (
                  <div key={provider}>
                    <div className="rw-model-group-label">
                      {provider}
                      {providerNote(provider) && (
                        <span title="opencode-go usa a sua assinatura; modelos opencode sem “-free” gastam créditos Zen">
                          {providerNote(provider)}
                        </span>
                      )}
                    </div>
                    <div role="group" aria-label={provider}>
                      {items.map(renderModelRow)}
                    </div>
                  </div>
                ))}
                {filtered.length === 0 && (
                  <div className="rw-model-empty">
                    Nenhum modelo encontrado{query ? ` para “${query}”` : ""}.
                  </div>
                )}
              </div>
            </div>
            {showEffortColumn && onEffortChange && (
              <div
                ref={effortColRef}
                className="rw-model-effort-col"
                data-model-picker-effort="true"
              >
                <div className="rw-model-effort-head">
                  <span>Effort</span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Effort do modelo"
                  className="rw-model-effort-list"
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      inputRef.current?.focus();
                      return;
                    }
                    moveBetweenEffortRows(event, () => close());
                  }}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!effort}
                    disabled={effortDisabled}
                    data-effort-row="true"
                    data-effort-level="Padrão"
                    className={`rw-model-effort-row${!effort ? " is-selected" : ""}`}
                    onClick={() => onEffortChange("")}
                  >
                    <span>Padrão</span>
                    {!effort && <Icon name="check" size={12} />}
                  </button>
                  {effectiveEfforts.map((level) => {
                    const checked = effort === level;
                    const levelLabel = formatEffortLabel(level);
                    return (
                      <button
                        key={level}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={effortDisabled}
                        data-effort-row="true"
                        data-effort-level={levelLabel}
                        className={`rw-model-effort-row${checked ? " is-selected" : ""}`}
                        onClick={() => onEffortChange(level)}
                      >
                        <span>{levelLabel}</span>
                        {checked && <Icon name="check" size={12} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="rw-model-footer">
            <span>
              {loading
                ? "Consultando o harness…"
                : `${filtered.length} de ${models.length} modelos`}
            </span>
            {onRefresh && (
              <button
                type="button"
                className="rw-model-refresh"
                disabled={refreshing}
                onClick={onRefresh}
              >
                Atualizar lista
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
