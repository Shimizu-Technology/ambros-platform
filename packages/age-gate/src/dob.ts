import { AGE_GATE_MIN_AGE } from "./types.js";

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export type DobValidationErrorCode =
  | "empty"
  | "invalid_month"
  | "invalid_day"
  | "invalid_year"
  | "invalid_calendar_date"
  | "future_date";

export type DobEvaluationResult =
  | { kind: "invalid"; code: DobValidationErrorCode; message: string }
  | { kind: "eligible"; minAge: number }
  | { kind: "underage"; minAge: number };

export interface EvaluateDobOptions {
  minAge?: number;
  now?: Date | CalendarDate;
  timeZone?: string;
}

export const MIN_BIRTH_YEAR = 1900;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function isCalendarDate(value: Date | CalendarDate): value is CalendarDate {
  return !(value instanceof Date);
}

export function getReferenceDate(
  now: Date | CalendarDate = new Date(),
  timeZone?: string,
): CalendarDate {
  if (isCalendarDate(now)) {
    return { year: now.year, month: now.month, day: now.day };
  }

  if (timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);

    const year = Number(parts.find((part) => part.type === "year")?.value);
    const month = Number(parts.find((part) => part.type === "month")?.value);
    const day = Number(parts.find((part) => part.type === "day")?.value);
    return { year, month, day };
  }

  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

/**
 * Conservative 21+ boundary rule (co-signed Q5 D5):
 * A Feb 29 birth date turns `minAge` on March 1 in non-leap years
 * (so Feb 28 fails and March 1 passes).
 */
export function getEligibilityDate(dob: CalendarDate, minAge = AGE_GATE_MIN_AGE): CalendarDate {
  const targetYear = dob.year + minAge;
  if (dob.month === 2 && dob.day === 29 && !isLeapYear(targetYear)) {
    return { year: targetYear, month: 3, day: 1 };
  }
  return { year: targetYear, month: dob.month, day: dob.day };
}

export function isEligibleForMinAge(
  dob: CalendarDate,
  today: CalendarDate,
  minAge = AGE_GATE_MIN_AGE,
): boolean {
  const eligibilityDate = getEligibilityDate(dob, minAge);
  return compareCalendarDates(today, eligibilityDate) >= 0;
}

export function evaluateDob(
  monthRaw: string,
  dayRaw: string,
  yearRaw: string,
  options: EvaluateDobOptions = {},
): DobEvaluationResult {
  const minAge = options.minAge ?? AGE_GATE_MIN_AGE;
  const monthText = monthRaw.trim();
  const dayText = dayRaw.trim();
  const yearText = yearRaw.trim();

  if (!monthText && !dayText && !yearText) {
    return {
      kind: "invalid",
      code: "empty",
      message: "Enter your full date of birth (MM / DD / YYYY).",
    };
  }

  if (!/^\d{1,2}$/.test(monthText)) {
    return {
      kind: "invalid",
      code: "invalid_month",
      message: "Enter a valid 2-digit month (01–12).",
    };
  }

  const month = Number(monthText);
  if (month < 1 || month > 12) {
    return {
      kind: "invalid",
      code: "invalid_month",
      message: "Month must be between 01 and 12.",
    };
  }

  if (!/^\d{1,2}$/.test(dayText)) {
    return {
      kind: "invalid",
      code: "invalid_day",
      message: "Enter a valid 2-digit day (01–31).",
    };
  }

  const day = Number(dayText);
  if (day < 1 || day > 31) {
    return {
      kind: "invalid",
      code: "invalid_day",
      message: "Day must be between 01 and 31.",
    };
  }

  if (!/^\d{4}$/.test(yearText)) {
    return {
      kind: "invalid",
      code: "invalid_year",
      message: "Enter a full 4-digit birth year (YYYY).",
    };
  }

  const year = Number(yearText);
  if (year < MIN_BIRTH_YEAR) {
    return {
      kind: "invalid",
      code: "invalid_year",
      message: `Birth year must be ${MIN_BIRTH_YEAR} or later.`,
    };
  }

  const maxDay = daysInMonth(year, month);
  if (day > maxDay) {
    return {
      kind: "invalid",
      code: "invalid_calendar_date",
      message: "Enter a real calendar date.",
    };
  }

  const dob: CalendarDate = { year, month, day };
  const today = getReferenceDate(options.now, options.timeZone);

  if (compareCalendarDates(dob, today) > 0) {
    return {
      kind: "invalid",
      code: "future_date",
      message: "Date of birth cannot be in the future.",
    };
  }

  if (isEligibleForMinAge(dob, today, minAge)) {
    return { kind: "eligible", minAge };
  }

  return { kind: "underage", minAge };
}

/**
 * Splits pasted DOB strings such as "01/15/1995", "1-5-1995", or "01151995"
 * into segmented MM / DD / YYYY strings.
 */
export function splitPastedDob(raw: string): { month: string; day: string; year: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const delimited = trimmed.match(/^(\d{1,2})[\s/.-]+(\d{1,2})[\s/.-]+(\d{4})$/);
  if (delimited && delimited[1] && delimited[2] && delimited[3]) {
    return {
      month: delimited[1].padStart(2, "0"),
      day: delimited[2].padStart(2, "0"),
      year: delimited[3],
    };
  }

  const digitsOnly = trimmed.replace(/\D/g, "");
  if (digitsOnly.length === 8) {
    return {
      month: digitsOnly.slice(0, 2),
      day: digitsOnly.slice(2, 4),
      year: digitsOnly.slice(4, 8),
    };
  }

  return null;
}
