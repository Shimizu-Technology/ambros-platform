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

const GUAM = "Pacific/Guam";

/** The time zone a list will really use: the one given if the browser knows it, else Guam. */
export function resolveZone(timeZone: string | null | undefined): string {
  const tz = (timeZone ?? "").trim();
  if (!tz) return GUAM;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return GUAM;
  }
}

function parts(iso: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { timeZone: resolveZone(timeZone), ...options }).format(
    new Date(iso),
  );
}

/**
 * A time zone in words: "Pacific/Guam" → "Guam time". An unknown or empty zone is labelled as
 * Guam, the zone the times then fall back to.
 */
export function zoneWords(timeZone: string | null | undefined): string {
  const place = resolveZone(timeZone).split("/").pop()?.replace(/_/g, " ") ?? "";
  return `${place || "Guam"} time`;
}

/**
 * A moment in an island's own clock: "Nov 20, 2026, 10:00 AM Saipan time" (or without the zone
 * words when the caller names the zone once for a range). A missing or broken date says so.
 */
export function plainWhen(
  iso: string | null | undefined,
  timeZone: string | null | undefined,
  { zone = true }: { zone?: boolean } = {},
): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "Date not set";
  const when = parts(iso, resolveZone(timeZone), {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return zone ? `${when} ${zoneWords(timeZone)}` : when;
}

/**
 * When an event runs, in its own island's time: "Sun, Aug 15, 2027 · 6:00 PM – 9:00 PM Guam time".
 * An end on another day names that day too.
 */
export function eventWhen(event: Pick<AdminCuratedEvent, "starts_at" | "ends_at" | "timezone">): {
  date: string;
  time: string;
} {
  const tz = resolveZone(event.timezone);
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

/**
 * The status word for one announcement. "Live now" only when the site really shows it (the API's
 * PublicVisibility answer): a running notice for a hidden island says "Hidden island" instead.
 */
export function announcementStatusLabel(
  item: Pick<AdminAnnouncement, "status" | "publicly_visible">,
): string {
  const tab = announcementTab(item);
  if (tab === "live" && item.publicly_visible === false) return "Hidden island";
  return ANNOUNCEMENT_STATUS_LABEL[tab];
}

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

// Contact links: the same rules as the public site's desks (apps/ambros/src/lib/contactDesks.ts),
// so a number or address the site won't link is never a link here either.

const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
const EXTENSION = /^(.*?)\s*(?:ext\.?|x)\s*(\d{1,6})$/i;

/**
 * `+1 (671) 477-1826` → `tel:+16714771826`. Ten digits, or eleven starting with 1, are North
 * American numbers (+1). An international number needs 7 to 15 digits after the +. A trailing
 * "ext. 12" or "x12" becomes `;ext=12`. Anything else (letters, a + in the middle) gets no link.
 */
export function telHref(raw: string | null | undefined): string | null {
  let value = (raw ?? "").trim();
  let ext = "";
  const extension = EXTENSION.exec(value);
  if (extension) {
    value = extension[1]!.trim();
    ext = `;ext=${extension[2]}`;
  }
  if (!value || /[^0-9+()\s.-]/.test(value) || value.lastIndexOf("+") > 0) return null;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) {
    if (digits.length < 7 || digits.length > 15) return null;
    return `tel:+${digits}${ext}`;
  }
  if (digits.length === 10) return `tel:+1${digits}${ext}`;
  if (digits.length === 11 && digits.startsWith("1")) return `tel:+${digits}${ext}`;
  return null;
}

/** Percent-encodes each side of the last @ so `#` or `?` can't become a fragment or query. */
export function mailtoHref(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!EMAIL_PATTERN.test(value)) return null;
  const at = value.lastIndexOf("@");
  return `mailto:${encodeURIComponent(value.slice(0, at))}@${encodeURIComponent(value.slice(at + 1))}`;
}
