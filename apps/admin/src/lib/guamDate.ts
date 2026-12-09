const GUAM_TIMEZONE = "Pacific/Guam";

/** Today's date in Guam as YYYY-MM-DD, plus `days`. */
export function guamDatePlus(days: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: GUAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
