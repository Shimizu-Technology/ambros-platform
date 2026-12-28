import type { CurrentEvent, EventSource } from "../data/types";
import { DAY_MS, guamDaysBetween, startOfGuamDay, weekdayShort, weekendFriday } from "./time";

/**
 * The This Week filters (p2.02). Time filters are Guam calendar days (Pacific/Guam, UTC+10 with no
 * daylight saving), whatever the visitor's device zone is. Source filters cover every upcoming day.
 */
export type EventFilter = "all" | "tonight" | "weekend" | "hafapass" | "hafagolf" | "giveaways";

export const FILTER_OPTIONS: { id: EventFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "tonight", label: "Tonight" },
  { id: "weekend", label: "This Weekend" },
  { id: "hafapass", label: "HåfaPass 21+" },
  { id: "hafagolf", label: "HafaGolf" },
  { id: "giveaways", label: "Giveaways" },
];

const EVENING_HOUR = 17;
const FILTER_IDS = new Set<string>(FILTER_OPTIONS.map((o) => o.id));

/** The filter in the URL (`?filter=`). Older `?when=` links still work; anything else is All. */
export function parseFilter(params: URLSearchParams): EventFilter {
  const value = params.get("filter");
  if (value && FILTER_IDS.has(value)) return value as EventFilter;
  const legacy = params.get("when");
  if (legacy === "tonight" || legacy === "weekend") return legacy;
  return "all";
}

/** Where an event comes from (its API `source_kind`), whether or not it has a partner link. */
export const eventSource = (e: CurrentEvent): EventSource => e.source;

/** [from, to) instants of a time filter, or null for the source filters (all upcoming days). */
export function filterWindow(filter: EventFilter, now: number): [number, number] | null {
  const today = startOfGuamDay(now);
  if (filter === "tonight") return [today + EVENING_HOUR * 3_600_000, today + DAY_MS];
  if (filter === "weekend") {
    const fri = weekendFriday(now);
    return [Math.max(today, fri), fri + 3 * DAY_MS];
  }
  return null;
}

/** True once an event with a known end time has finished. */
export function eventHasEnded(e: CurrentEvent, now: number): boolean {
  const end = e.endsAt ? Date.parse(e.endsAt) : NaN;
  return !Number.isNaN(end) && end <= now;
}

/** True while an event with a known end time is running. */
export function eventIsHappening(e: CurrentEvent, now: number): boolean {
  return Date.parse(e.startsAt) <= now && Boolean(e.endsAt) && !eventHasEnded(e, now);
}

/** Guam hour (0–23) of an instant. Guam is UTC+10 with no daylight saving. */
const guamHour = (at: number) => new Date(at + 10 * 3600 * 1000).getUTCHours();

/**
 * The row's day word: "Now" while it runs (the 58px column has no room for "Happening now"),
 * "Today" before 5 PM Guam time, "Tonight" from 5 PM, or the weekday ("Fri").
 */
export function eventDayLabel(e: CurrentEvent, now: number): string {
  const at = Date.parse(e.startsAt);
  if (eventIsHappening(e, now)) return "Now";
  if (guamDaysBetween(now, at) === 0) return guamHour(at) >= EVENING_HOUR ? "Tonight" : "Today";
  return weekdayShort(at);
}

/** Events for a filter, soonest first. Past Guam days and finished events drop off. */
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
      if (eventHasEnded(e, now)) return false;
      if (range) {
        const [from, to] = range;
        if (at >= to) return false;
        if (at >= from) return true;
        // An earlier start only belongs to Tonight if a known end overlaps the evening.
        return filter === "tonight" && !!e.endsAt && Date.parse(e.endsAt) > from;
      }
      if (at < today) return false;
      if (filter === "hafapass") return eventSource(e) === "hafapass" && e.adultOnly;
      if (filter === "hafagolf") return eventSource(e) === "hafagolf";
      if (filter === "giveaways") return Boolean(e.isGiveaway);
      return true;
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** Fill a short weekend list with the first picks starting on Monday in Guam. */
export function comingUp(
  events: CurrentEvent[],
  now: number,
  weekendCount: number,
): CurrentEvent[] {
  const monday = filterWindow("weekend", now)?.[1];
  return monday && weekendCount < 3
    ? filterEvents(events, "all", monday).slice(0, 3 - weekendCount)
    : [];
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

export function eventWhere(e: CurrentEvent): string {
  if (e.area) return `${e.venue}, ${e.area}`;
  return e.venue === "Guam" && e.source === "hafagolf" ? "Choose your course on HafaGolf" : e.venue;
}
