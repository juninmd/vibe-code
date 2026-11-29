import { type ReactNode, useEffect, useId, useState } from "react";
import { Icon } from "./Icon";

export type NavGroupItem<T extends string> = {
  id: T;
  label: string;
  icon: Parameters<typeof Icon>[0]["name"];
  count?: number;
};

/** One sidebar button that folds several views; stays open while one of them is shown. */
export function NavGroup<T extends string>({
  label,
  icon,
  items,
  current,
  onSelect,
}: {
  label: ReactNode;
  icon: Parameters<typeof Icon>[0]["name"];
  items: NavGroupItem<T>[];
  current: string;
  onSelect: (id: T) => void;
}) {
  const containsCurrent = items.some((item) => item.id === current);
  const [open, setOpen] = useState(containsCurrent);
  const listId = useId();
  useEffect(() => {
    if (containsCurrent) setOpen(true);
  }, [containsCurrent]);
  return (
    <div className={`rw-nav-group ${open ? "open" : ""}`}>
      <button
        type="button"
        className={`rw-nav-item ${containsCurrent && !open ? "selected" : ""}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={icon} />
        {label}
        <span className="rw-nav-group-caret" aria-hidden="true">
          <Icon name="chevron" size={13} />
        </span>
      </button>
      {open && (
        <div id={listId} className="rw-nav-subitems">
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`rw-nav-item rw-nav-subitem ${current === item.id ? "selected" : ""}`}
              aria-current={current === item.id ? "page" : undefined}
              onClick={() => onSelect(item.id)}
            >
              <Icon name={item.icon} size={15} />
              {item.label}
              {item.count !== undefined && <span className="rw-nav-count">{item.count}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
