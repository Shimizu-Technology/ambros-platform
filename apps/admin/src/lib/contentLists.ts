import type {
  AdminAnnouncement,
  AdminCuratedEvent,
  AdminPromotion,
  EventSiteScope,
} from "../types/admin";

// Slice W1: what the content lists show at a glance, in plain words (never slugs or raw codes).

/** The best URL for a list thumbnail: the small size when there is one. */
export function thumbSrc(
  media: { thumb_url?: string | null; url?: string | null } | null | undefined,
): string | null {
  return media?.thumb_url ?? media?.url ?? null;
}

/** Where an event shows, in words. */
export const SITE_LABEL: Record<EventSiteScope, string> = {
  ambros: "Ambros website",
  current: "Current Guam app",
  both: "Ambros website and Current Guam app",
};

/** A slug nobody has a name for, as words ("saipan-marpac" → "Saipan Marpac"). */
export function wordsFromSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** The names for a list of slugs (islands, divisions), from the records that carry them. */
export function namesForSlugs(slugs: string[], refs: { slug: string; name: string }[]): string[] {
  const names = new Map(refs.map((ref) => [ref.slug, ref.name]));
  return slugs.map((slug) => names.get(slug) ?? wordsFromSlug(slug));
}

/** One filter tab over a list: its value, label and how many rows it holds. */
export interface ListTab<T extends string> {
  value: T;
  label: string;
  count: number;
}

/** Tabs with their counts, in the given order. */
export function tabsWithCounts<T extends string, R>(
  rows: R[],
  bucket: (row: R) => T,
  labels: [T, string][],
): ListTab<T>[] {
  const counts = new Map<T, number>();
  for (const row of rows) counts.set(bucket(row), (counts.get(bucket(row)) ?? 0) + 1);
  return labels.map(([value, label]) => ({ value, label, count: counts.get(value) ?? 0 }));
}

/** The tab to open: the one chosen, else the first tab that has rows, else the first tab. */
export function openTab<T extends string>(tabs: ListTab<T>[], chosen: T | null): T {
  if (chosen && tabs.some((tab) => tab.value === chosen)) return chosen;
  return (tabs.find((tab) => tab.count > 0) ?? tabs[0]!).value;
}

// Events ---------------------------------------------------------------------------------------

export type EventListTab = "upcoming" | "past" | "hidden";

export const EVENT_TABS: [EventListTab, string][] = [
  ["upcoming", "Upcoming"],
  ["past", "Past"],
  ["hidden", "Hidden"],
];

/** Hidden events go under Hidden; the rest are past once they have finished (or started, with no end). */
export function eventTab(
  event: Pick<AdminCuratedEvent, "active" | "starts_at" | "ends_at">,
  now: number = Date.now(),
): EventListTab {
  if (!event.active) return "hidden";
  const end = Date.parse(event.ends_at ?? event.starts_at);
  return Number.isFinite(end) && end < now ? "past" : "upcoming";
}

function parts(iso: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-US", { timeZone: "Pacific/Guam", ...options }).format(
      new Date(iso),
    );
  }
}

/** A time zone in words: "Pacific/Guam" → "Guam time". */
export function zoneWords(timeZone: string): string {
  const place = timeZone.split("/").pop()?.replace(/_/g, " ") ?? "";
  return place ? `${place} time` : "Guam time";
}

/** A moment in an island's own clock: "Nov 20, 2026, 10:00 AM Saipan time". */
export function plainWhen(iso: string, timeZone: string): string {
  if (Number.isNaN(Date.parse(iso))) return iso;
  const tz = timeZone || "Pacific/Guam";
  const when = parts(iso, tz, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when} ${zoneWords(tz)}`;
}

/**
 * When an event runs, in its own island's time: "Sun, Aug 15, 2027 · 6:00 PM – 9:00 PM Guam time".
 * An end on another day names that day too.
 */
export function eventWhen(event: Pick<AdminCuratedEvent, "starts_at" | "ends_at" | "timezone">): {
  date: string;
  time: string;
} {
  const tz = event.timezone || "Pacific/Guam";
  if (Number.isNaN(Date.parse(event.starts_at))) return { date: "Date not set", time: "" };
  const day = (iso: string) =>
    parts(iso, tz, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const clock = (iso: string) => parts(iso, tz, { hour: "numeric", minute: "2-digit" });
  const zone = zoneWords(tz);
  const date = day(event.starts_at);
  if (!event.ends_at || Number.isNaN(Date.parse(event.ends_at))) {
    return { date, time: `${clock(event.starts_at)} ${zone}`.trim() };
  }
  const endDay = day(event.ends_at);
  const end = endDay === date ? clock(event.ends_at) : `${endDay}, ${clock(event.ends_at)}`;
  return { date, time: `${clock(event.starts_at)} – ${end} ${zone}`.trim() };
}

// Promotions -----------------------------------------------------------------------------------

export type PromotionListTab = "running" | "scheduled" | "ended" | "hidden";

export const PROMOTION_TABS: [PromotionListTab, string][] = [
  ["running", "Running"],
  ["scheduled", "Scheduled"],
  ["ended", "Ended"],
  ["hidden", "Hidden"],
];

const PROMOTION_TAB_FOR: Record<AdminPromotion["status"], PromotionListTab> = {
  live: "running",
  scheduled: "scheduled",
  ended: "ended",
  inactive: "hidden",
};

export function promotionTab(promotion: Pick<AdminPromotion, "status">): PromotionListTab {
  return PROMOTION_TAB_FOR[promotion.status] ?? "hidden";
}

export const PROMOTION_STATUS_LABEL: Record<PromotionListTab, string> = {
  running: "Running",
  scheduled: "Scheduled",
  ended: "Ended",
  hidden: "Hidden",
};

// Announcements --------------------------------------------------------------------------------

export type AnnouncementListTab = "live" | "scheduled" | "ended" | "hidden";

export const ANNOUNCEMENT_TABS: [AnnouncementListTab, string][] = [
  ["live", "Live"],
  ["scheduled", "Scheduled"],
  ["ended", "Ended"],
  ["hidden", "Hidden"],
];

const ANNOUNCEMENT_TAB_FOR: Record<AdminAnnouncement["status"], AnnouncementListTab> = {
  live: "live",
  scheduled: "scheduled",
  expired: "ended",
  inactive: "hidden",
};

export function announcementTab(item: Pick<AdminAnnouncement, "status">): AnnouncementListTab {
  return ANNOUNCEMENT_TAB_FOR[item.status] ?? "hidden";
}

export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementListTab, string> = {
  live: "Live now",
  scheduled: "Scheduled",
  ended: "Ended",
  hidden: "Hidden",
};

// The chosen tab, kept in the address so a refresh or a shared link opens the same list ----------

export function readListParam<T extends string>(key: string, allowed: readonly T[]): T | null {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get(key);
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export function writeListParam(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** A tel: link for a phone number as staff typed it (digits and a leading + only). */
export function telHref(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  if (digits.length < 3) return null;
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}
