/**
 * Calendar helpers in Pacific/Guam. Guam (ChST) is UTC+10 all year with no daylight saving, so a
 * Guam wall-clock time maps to one instant. Display strings always go through Intl with the Guam
 * zone, so the visitor's own device zone never changes a date or a weekday.
 */
export const GUAM_TZ = "Pacific/Guam";
const GUAM_OFFSET_MS = 10 * 3600 * 1000;
export const DAY_MS = 24 * 3600 * 1000;

export interface GuamDay {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  /** 0 = Sunday */
  weekday: number;
}

/** The Guam calendar day of an instant. */
export function guamDay(at: number | Date): GuamDay {
  const shifted = new Date((typeof at === "number" ? at : at.getTime()) + GUAM_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

/** The instant of a Guam wall-clock time. Day overflow rolls over (day 32 → next month). */
export function guamTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - GUAM_OFFSET_MS;
}

/** Midnight in Guam at the start of the instant's Guam day. */
export function startOfGuamDay(at: number): number {
  const d = guamDay(at);
  return guamTime(d.year, d.month, d.day);
}

/** Whole Guam calendar days from `from` to `to` (negative when `to` is earlier). */
export function guamDaysBetween(from: number, to: number): number {
  return Math.round((startOfGuamDay(to) - startOfGuamDay(from)) / DAY_MS);
}

function fmt(at: number, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: GUAM_TZ, ...options }).format(at);
}

/** "Fri" */
export const weekdayShort = (at: number) => fmt(at, { weekday: "short" });
/** "Friday, Dec 11" */
export const dayLong = (at: number) => fmt(at, { weekday: "long", month: "short", day: "numeric" });
/** "Friday, December 11" */
export const dayLonger = (at: number) =>
  fmt(at, { weekday: "long", month: "long", day: "numeric" });
/** "Dec 11" */
export const monthDay = (at: number) => fmt(at, { month: "short", day: "numeric" });
/** "Dec" */
export const monthShort = (at: number) => fmt(at, { month: "short" });
/** "Sat, Dec 19" */
export const weekdayMonthDay = (at: number) =>
  fmt(at, { weekday: "short", month: "short", day: "numeric" });

/** "6 PM", "7:30 AM" */
export function clockLabel(at: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM_TZ,
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(at);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const period = (parts.find((p) => p.type === "dayPeriod")?.value ?? "").toUpperCase();
  return `${hour}${minute === "00" ? "" : `:${minute}`} ${period}`.trim();
}

/** "Fri 12.11 · 6 PM": the drop's release line. */
export function dropWhenShort(at: number): string {
  const d = guamDay(at);
  return `${weekdayShort(at)} ${String(d.month).padStart(2, "0")}.${String(d.day).padStart(2, "0")} · ${clockLabel(at)}`;
}

/** "Friday, Dec 11 at 6 PM" */
export function dropWhenLong(at: number): string {
  return `${dayLong(at)} at ${clockLabel(at)}`;
}

/** Friday of the weekend that is on now or coming next (Fri–Sun count as "this weekend"). */
export function weekendFriday(now: number): number {
  const today = startOfGuamDay(now);
  const wd = guamDay(now).weekday;
  const back = wd === 5 ? 0 : wd === 6 ? 1 : wd === 0 ? 2 : -(5 - wd);
  return today - back * DAY_MS;
}
