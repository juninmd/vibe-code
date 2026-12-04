// Inspired by T3 Code ModelListRow & ModelPickerContent favorites
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const FAVORITES_STORAGE_KEY = "rw.favorite-models";
const FAVORITES_SYNC_EVENT = "rw:favorite-models-changed";

export function parseFavoriteModels(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
    return result;
  } catch {
    return [];
  }
}

export function loadFavoriteModels(storage?: Pick<Storage, "getItem">): string[] {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    return target ? parseFavoriteModels(target.getItem(FAVORITES_STORAGE_KEY)) : [];
  } catch {
    return [];
  }
}

export function saveFavoriteModels(
  ids: readonly string[],
  storage?: Pick<Storage, "setItem">
): void {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    target?.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Private browsing or storage quota exceeded: keep favorites in memory.
  }
}

export function toggleFavoriteModel(ids: readonly string[], modelId: string): string[] {
  const clean = modelId.trim();
  if (!clean) return [...ids];
  if (ids.includes(clean)) {
    return ids.filter((item) => item !== clean);
  }
  return [clean, ...ids];
}

/** Reactive localStorage-backed model favorites list, synced across open pickers. */
export function useFavoriteModels() {
  const [favorites, setFavorites] = useState<string[]>(() => loadFavoriteModels());
  // Mirrors the latest list so toggles compute from it outside the state updater.
  const latest = useRef(favorites);

  const apply = useCallback((next: string[]) => {
    latest.current = next;
    setFavorites(next);
  }, []);

  useEffect(() => {
    const sync = () => apply(loadFavoriteModels());
    const onStorage = (event: StorageEvent) => {
      if (event.key === FAVORITES_STORAGE_KEY) sync();
    };
    window.addEventListener(FAVORITES_SYNC_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(FAVORITES_SYNC_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [apply]);

  const toggleFavorite = useCallback(
    (modelId: string) => {
      const next = toggleFavoriteModel(latest.current, modelId);
      apply(next);
      saveFavoriteModels(next);
      window.dispatchEvent(new CustomEvent(FAVORITES_SYNC_EVENT));
    },
    [apply]
  );

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const isFavorite = useCallback((modelId: string) => favoriteSet.has(modelId), [favoriteSet]);

  return { favorites, favoriteSet, isFavorite, toggleFavorite };
}
