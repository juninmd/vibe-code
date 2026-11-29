import type { Session } from "./model";

export interface DayGroup {
  label: string;
  sessions: Session[];
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

function dayLabel(date: Date, now: Date): string {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(date) === dayKey(now)) return "Hoje";
  if (dayKey(date) === dayKey(yesterday)) return "Ontem";
  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Groups sessions by the local day they last changed, newest day and session first. */
export function groupSessionsByDay(sessions: Session[], now = new Date()): DayGroup[] {
  const dated = sessions.map((session) => {
    const time = Date.parse(session.updatedAt);
    return { session, time: Number.isNaN(time) ? 0 : time };
  });
  dated.sort((a, b) => b.time - a.time);
  const groups: DayGroup[] = [];
  const byKey = new Map<string, DayGroup>();
  for (const { session, time } of dated) {
    const date = new Date(time);
    const key = time ? dayKey(date) : "undated";
    let group = byKey.get(key);
    if (!group) {
      group = { label: time ? dayLabel(date, now) : "Sem data", sessions: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.sessions.push(session);
  }
  return groups;
}
