import type { CurrentEvent } from "../data/types";
import { DAY_MS, startOfGuamDay, weekendFriday } from "./time";

export type When = "tonight" | "weekend" | "week";
export const WHEN_OPTIONS: { id: When; label: string }[] = [
  { id: "tonight", label: "Tonight" },
  { id: "weekend", label: "This weekend" },
  { id: "week", label: "All week" },
];

export const parseWhen = (value: string | null): When =>
  value === "tonight" || value === "week" ? value : "weekend";

/** Events for a filter, evaluated on Guam calendar days, soonest first. Past days drop off. */
export function filterEvents(events: CurrentEvent[], when: When, now: number): CurrentEvent[] {
  const today = startOfGuamDay(now);
  let from = today;
  let to = today + DAY_MS;
  if (when === "weekend") {
    const fri = weekendFriday(now);
    from = Math.max(today, fri);
    to = fri + 3 * DAY_MS;
  } else if (when === "week") {
    to = today + 7 * DAY_MS;
  }
  return events
    .filter((e) => {
      const at = Date.parse(e.startsAt);
      return at >= from && at < to;
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** Groups by Guam day for the Events list. */
export function groupByDay(events: CurrentEvent[]): { day: number; events: CurrentEvent[] }[] {
  const groups = new Map<number, CurrentEvent[]>();
  for (const e of events) {
    const day = startOfGuamDay(Date.parse(e.startsAt));
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, list]) => ({ day, events: list }));
}

export const eventWhere = (e: CurrentEvent) => (e.area ? `${e.venue}, ${e.area}` : e.venue);
