import { sessionTitle } from "../model";
import type { BoardCard, BoardColumn } from "./board";

export type PrFilter = "open" | "draft" | "none";
export const PR_FILTERS: { id: PrFilter; label: string }[] = [
  { id: "open", label: "PR aberto" },
  { id: "draft", label: "Rascunho" },
  { id: "none", label: "Sem PR" },
];

export interface BoardFilters {
  query: string;
  pr: ReadonlySet<PrFilter>;
}
export const noFilters = (): BoardFilters => ({ query: "", pr: new Set() });
export const hasFilters = (f: BoardFilters) => f.query.trim() !== "" || f.pr.size > 0;

function prKind(card: BoardCard): PrFilter {
  if (!card.task.prUrl) return "none";
  return card.pr?.draft ? "draft" : "open";
}

/** A card matches when it fits the text and any one of the chosen PR states (OR within a group). */
export function matchesBoard(card: BoardCard, filters: BoardFilters): boolean {
  const q = filters.query.trim().toLowerCase();
  if (q) {
    const text = `${sessionTitle(card.task)} ${card.task.branchName ?? ""}`.toLowerCase();
    if (!text.includes(q)) return false;
  }
  return filters.pr.size === 0 || filters.pr.has(prKind(card));
}

export function filterBoard(
  columns: Record<BoardColumn, BoardCard[]>,
  filters: BoardFilters
): Record<BoardColumn, BoardCard[]> {
  if (!hasFilters(filters)) return columns;
  const out = {} as Record<BoardColumn, BoardCard[]>;
  for (const id of Object.keys(columns) as BoardColumn[])
    out[id] = columns[id].filter((card) => matchesBoard(card, filters));
  return out;
}
