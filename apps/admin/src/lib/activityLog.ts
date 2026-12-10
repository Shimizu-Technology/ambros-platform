import { guamDatePlus } from "./guamDate";
import type { AuditAreaKey, AuditLogEntry, AuditLogQuery } from "../types/admin";

const GUAM = "Pacific/Guam";

export type WhenPreset = "" | "today" | "7d" | "30d" | "custom";

/** What the Activity log shows, as kept in the address bar so reload and Back keep it. */
export interface ActivityFilters {
  /** "" (everyone), "system" (Automatic), "member" (Rewards members) or a staff user id. */
  who: string;
  area: AuditAreaKey | "";
  when: WhenPreset;
  /** Custom range only, Guam calendar days (YYYY-MM-DD). */
  from: string;
  to: string;
  /** Show automatic entries (off by default). */
  auto: boolean;
  page: number;
}

export const DEFAULT_FILTERS: ActivityFilters = {
  who: "",
  area: "",
  when: "",
  from: "",
  to: "",
  auto: false,
  page: 1,
};

/** URL keys the Activity log owns; the shell clears them when the section changes. */
export const ACTIVITY_URL_KEYS = ["who", "area", "when", "from", "to", "auto", "page"] as const;

/** The areas the API groups actions into (AuditLogVocabulary::AREAS), in the same order. */
export const AREA_OPTIONS: { key: AuditAreaKey; label: string }[] = [
  { key: "staff", label: "Staff & roles" },
  { key: "ambros", label: "Ambros site" },
  { key: "current", label: "Current Guam" },
  { key: "careers", label: "HR & careers" },
  { key: "inquiries", label: "Inquiries" },
  { key: "rewards", label: "Rewards" },
  { key: "system", label: "System" },
];
const AREA_KEYS: readonly string[] = AREA_OPTIONS.map((option) => option.key);
const WHEN_VALUES: readonly WhenPreset[] = ["today", "7d", "30d", "custom"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function readFilters(search: string): ActivityFilters {
  const params = new URLSearchParams(search);
  const who = params.get("who") ?? "";
  const area = params.get("area") ?? "";
  const when = params.get("when") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const page = Number.parseInt(params.get("page") ?? "1", 10);
  return {
    who: who === "system" || who === "member" || /^\d+$/.test(who) ? who : "",
    area: AREA_KEYS.includes(area) ? (area as AuditAreaKey) : "",
    when: (WHEN_VALUES as readonly string[]).includes(when) ? (when as WhenPreset) : "",
    from: DATE.test(from) ? from : "",
    to: DATE.test(to) ? to : "",
    auto: params.get("auto") === "1",
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

/** The same URL with the Activity log's keys replaced by `filters` (defaults are left out). */
export function writeFilters(href: string, filters: ActivityFilters): string {
  const url = new URL(href);
  ACTIVITY_URL_KEYS.forEach((key) => url.searchParams.delete(key));
  if (filters.who) url.searchParams.set("who", filters.who);
  if (filters.area) url.searchParams.set("area", filters.area);
  if (filters.when) url.searchParams.set("when", filters.when);
  if (filters.when === "custom" && filters.from) url.searchParams.set("from", filters.from);
  if (filters.when === "custom" && filters.to) url.searchParams.set("to", filters.to);
  if (filters.auto) url.searchParams.set("auto", "1");
  if (filters.page > 1) url.searchParams.set("page", String(filters.page));
  return `${url.pathname}${url.search}${url.hash}`;
}

/** "Pick dates" with no dates picked yet narrows nothing, so it isn't a filter. */
export function hasActiveFilters(filters: ActivityFilters): boolean {
  const when =
    filters.when === "custom" ? Boolean(filters.from || filters.to) : Boolean(filters.when);
  return Boolean(filters.who || filters.area || when);
}

/** The server query for these filters; "Last 7 days" counts today, in Guam. */
export function toQuery(filters: ActivityFilters, now: Date = new Date()): AuditLogQuery {
  const today = guamDatePlus(0, now);
  const range: Record<Exclude<WhenPreset, "" | "custom">, [string, string]> = {
    today: [today, today],
    "7d": [guamDatePlus(-6, now), today],
    "30d": [guamDatePlus(-29, now), today],
  };
  let from: string | undefined;
  let to: string | undefined;
  if (filters.when === "custom") {
    from = filters.from || undefined;
    to = filters.to || undefined;
  } else if (filters.when) {
    [from, to] = range[filters.when];
  }
  return {
    page: filters.page,
    actor: filters.who || undefined,
    area: filters.area || undefined,
    from,
    to,
    includeAutomatic: filters.who === "system" ? true : filters.auto,
  };
}

/** YYYY-MM-DD of an instant, in Guam. */
export function guamDayKey(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: GUAM,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/** "2:05 PM", Guam time. */
export function guamTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "Today", "Yesterday", "Mon, Dec 8", or "Mon, Dec 8, 2025" for another year. */
export function dayHeading(dayKey: string, now: Date = new Date()): string {
  if (dayKey === guamDatePlus(0, now)) return "Today";
  if (dayKey === guamDatePlus(-1, now)) return "Yesterday";
  const date = new Date(`${dayKey}T12:00:00Z`);
  const sameYear = dayKey.slice(0, 4) === guamDatePlus(0, now).slice(0, 4);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/** One line in the log; automatic repeats of the same thing collapse into it. */
export interface ActivityRow {
  entry: AuditLogEntry;
  /** Later automatic entries of the same kind folded into this line (oldest last). */
  repeats: AuditLogEntry[];
}

export interface ActivityDay {
  key: string;
  heading: string;
  rows: ActivityRow[];
}

/** Groups entries (newest first) by Guam day, folding back-to-back automatic repeats together. */
export function groupByDay(entries: AuditLogEntry[], now: Date = new Date()): ActivityDay[] {
  const days: ActivityDay[] = [];
  for (const entry of entries) {
    const key = guamDayKey(entry.created_at);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, heading: dayHeading(key, now), rows: [] };
      days.push(day);
    }
    const last = day.rows[day.rows.length - 1];
    // Fold only exact repeats: the headline must stay true for every folded entry.
    if (
      last &&
      entry.automatic &&
      last.entry.automatic &&
      last.entry.action === entry.action &&
      last.entry.summary === entry.summary
    ) {
      last.repeats.push(entry);
    } else {
      day.rows.push({ entry, repeats: [] });
    }
  }
  return days;
}
