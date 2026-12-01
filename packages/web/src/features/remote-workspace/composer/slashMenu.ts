export interface SlashItem {
  name: string;
  description: string;
}

/** The `/word` being typed at the start of the draft, or null once it has a space. */
export function slashQuery(draft: string): string | null {
  const match = /^\/([\w:.-]*)$/.exec(draft);
  return match ? match[1].toLowerCase() : null;
}

export function filterSlash(items: SlashItem[], query: string, limit = 8): SlashItem[] {
  const starts = items.filter((i) => i.name.toLowerCase().startsWith(query));
  const rest = items.filter(
    (i) => !starts.includes(i) && `${i.name} ${i.description}`.toLowerCase().includes(query)
  );
  return [...starts, ...rest].slice(0, limit);
}
