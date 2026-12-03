/** Index to focus after an arrow/Home/End key in a list; null when the key does not navigate. */
export function nextFocusIndex(key: string, index: number, count: number): number | null {
  if (count === 0 || index < 0) return null;
  if (key === "ArrowDown") return Math.min(index + 1, count - 1);
  if (key === "ArrowUp") return Math.max(index - 1, 0);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
