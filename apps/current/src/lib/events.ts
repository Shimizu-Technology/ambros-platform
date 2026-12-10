import type { CurrentEvent, EventSource } from "../data/types";
import { DAY_MS, startOfGuamDay, weekendFriday } from "./time";

/**
 * The This Week filters (p2.02). Time filters are Guam calendar days (Pacific/Guam, UTC+10 with no
 * daylight saving), whatever the visitor's device zone is. Source filters cover every upcoming day.
 */
export type EventFilter = "all" | "tonight" | "weekend" | "hafapass" | "hafagolf" | "giveaways";

export const FILTER_OPTIONS: { id: EventFilter; label: string; title: string }[] = [
  { id: "all", label: "All", title: "This week on Guam" },
  { id: "tonight", label: "Tonight", title: "Tonight" },
  { id: "weekend", label: "This Weekend", title: "This weekend" },
  { id: "hafapass", label: "HåfaPass 21+", title: "HåfaPass 21+" },
  { id: "hafagolf", label: "HafaGolf", title: "HafaGolf" },
  { id: "giveaways", label: "Giveaways", title: "Giveaways" },
];

const FILTER_IDS = new Set<string>(FILTER_OPTIONS.map((o) => o.id));

/** The filter in the URL (`?filter=`). Older `?when=` links still work; anything else is All. */
export function parseFilter(params: URLSearchParams): EventFilter {
  const value = params.get("filter");
  if (value && FILTER_IDS.has(value)) return value as EventFilter;
  const legacy = params.get("when");
  if (legacy === "tonight" || legacy === "weekend") return legacy;
  return "all";
}

/** Where an event comes from: a promoted HåfaPass event, the HafaGolf card, or our own listing. */
export const eventSource = (e: CurrentEvent): EventSource =>
  e.link.type === "calendar" ? "curated" : e.link.type;

/** [from, to) instants of a time filter, or null for the source filters (all upcoming days). */
export function filterWindow(filter: EventFilter, now: number): [number, number] | null {
  const today = startOfGuamDay(now);
  if (filter === "tonight") return [today, today + DAY_MS];
  if (filter === "weekend") {
    const fri = weekendFriday(now);
    return [Math.max(today, fri), fri + 3 * DAY_MS];
  }
  return null;
}

/** Events for a filter, soonest first. Past Guam days drop off. */
export function filterEvents(
  events: CurrentEvent[],
  filter: EventFilter,
  now: number,
): CurrentEvent[] {
  const today = startOfGuamDay(now);
  const range = filterWindow(filter, now);
  return events
    .filter((e) => {
      const at = Date.parse(e.startsAt);
      if (Number.isNaN(at)) return false;
      if (range) return at >= range[0] && at < range[1];
      if (at < today) return false;
      if (filter === "hafapass") return eventSource(e) === "hafapass" && e.adultOnly;
      if (filter === "hafagolf") return eventSource(e) === "hafagolf";
      if (filter === "giveaways") return Boolean(e.isGiveaway);
      return true;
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
