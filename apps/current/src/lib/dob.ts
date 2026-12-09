/**
 * Birth date entry for Rewards Join: three numeric fields (MM / DD / YYYY). The browser only
 * checks that the date is a real calendar date in the past; the 21+ decision is the server's
 * (ConsumerAgePolicy, Pacific/Guam). The date is sent once as YYYY-MM-DD and never stored or
 * logged on the client.
 */
import { guamDay } from "./time";

export const DOB_MAX_LENGTHS = [2, 2, 4] as const;

export type DobResult =
  | { ok: true; iso: string }
  | { ok: false; reason: "incomplete" | "not_a_date" | "future" | "too_old"; message: string };

const MESSAGES = {
  incomplete: "Enter your birth date as MM / DD / YYYY.",
  not_a_date: "That date doesn’t exist. Check the month and day.",
  future: "Check the year.",
  too_old: "Check the year.",
} as const;

const fail = (reason: keyof typeof MESSAGES): DobResult => ({
  ok: false,
  reason,
  message: MESSAGES[reason],
});

export const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Validates the three fields against today's date in Guam and returns YYYY-MM-DD. */
export function parseDob(
  mm: string,
  dd: string,
  yyyy: string,
  now: number = Date.now(),
): DobResult {
  if (!/^\d{1,2}$/.test(mm) || !/^\d{1,2}$/.test(dd) || !/^\d{4}$/.test(yyyy))
    return fail("incomplete");
  const m = Number(mm);
  const d = Number(dd);
  const y = Number(yyyy);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return fail("not_a_date");
  if (y < 1900) return fail("too_old");
  const today = guamDay(now);
  const later =
    y > today.year ||
    (y === today.year && (m > today.month || (m === today.month && d > today.day)));
  if (later) return fail("future");
  return { ok: true, iso: `${yyyy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
}

/** Digits only, clipped to the field's length. */
export function cleanDobField(value: string, index: 0 | 1 | 2): string {
  return value.replace(/\D/g, "").slice(0, DOB_MAX_LENGTHS[index]);
}

/** A pasted "MM/DD/YYYY", "MM-DD-YYYY" or "MMDDYYYY" split into the three fields. */
export function splitPastedDob(text: string): [string, string, string] | null {
  const t = text.trim();
  const m = t.match(/^(\d{1,2})\D(\d{1,2})\D(\d{4})$/) ?? t.match(/^(\d{2})(\d{2})(\d{4})$/);
  return m ? [m[1]!, m[2]!, m[3]!] : null;
}
