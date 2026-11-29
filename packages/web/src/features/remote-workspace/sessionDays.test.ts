import { describe, expect, it } from "vitest";
import type { Session } from "./model";
import { groupSessionsByDay } from "./sessionDays";

const session = (id: string, updatedAt: string) => ({ id, title: id, updatedAt }) as Session;
const now = new Date(2026, 10, 29, 10, 0);

describe("groupSessionsByDay", () => {
  it("puts the most recent work first under Hoje and Ontem, like the session sidebar", () => {
    const groups = groupSessionsByDay(
      [
        session("old", new Date(2026, 10, 18, 9).toISOString()),
        session("today-early", new Date(2026, 10, 29, 1).toISOString()),
        session("yesterday", new Date(2026, 10, 28, 23, 59).toISOString()),
        session("today-late", new Date(2026, 10, 29, 9).toISOString()),
      ],
      now
    );
    expect(groups.map((g) => g.label)).toEqual(["Hoje", "Ontem", "18 de nov."]);
    expect(groups[0].sessions.map((s) => s.id)).toEqual(["today-late", "today-early"]);
  });

  it("names the year for older years and keeps unparseable dates last instead of dropping them", () => {
    const groups = groupSessionsByDay(
      [session("bad", "not-a-date"), session("last-year", new Date(2025, 0, 3).toISOString())],
      now
    );
    expect(groups.map((g) => g.label)).toEqual(["3 de jan. de 2025", "Sem data"]);
    expect(groups[1].sessions[0].id).toBe("bad");
  });

  it("returns no groups for no sessions", () => {
    expect(groupSessionsByDay([], now)).toEqual([]);
  });
});
