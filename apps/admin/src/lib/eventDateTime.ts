const DEFAULT_EVENT_TIMEZONE = "Pacific/Guam";

const LOCAL_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function resolveSafeTimeZone(timeZone: string | null | undefined): string {
  const candidate = (timeZone ?? "").trim() || DEFAULT_EVENT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_EVENT_TIMEZONE;
  }
}

function extractZonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const map = new Map<string, string>();
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") {
      map.set(part.type, part.value);
    }
  }

  const rawHour = map.get("hour") ?? "00";
  const normalizedHour = rawHour === "24" ? "00" : rawHour;

  return {
    year: map.get("year") ?? "1970",
    month: map.get("month") ?? "01",
    day: map.get("day") ?? "01",
    hour: normalizedHour,
    minute: map.get("minute") ?? "00",
    second: map.get("second") ?? "00",
  };
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = extractZonedParts(new Date(utcMs), timeZone);
  const zonedAsUtcMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return zonedAsUtcMs - utcMs;
}

/**
 * Formats an ISO-8601 UTC timestamp into a `YYYY-MM-DDTHH:mm` wall-clock string
 * in the specified IANA `timeZone`, independent of the browser's local timezone.
 */
export function formatIsoForTimeZoneInput(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const safeTz = resolveSafeTimeZone(timeZone);
  const parts = extractZonedParts(date, safeTz);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/**
 * Parses a `YYYY-MM-DDTHH:mm` (or `YYYY-MM-DDTHH:mm:ss`) wall-clock string
 * interpreted in the specified IANA `timeZone` back into an exact UTC ISO-8601 string,
 * independent of the browser's local timezone.
 */
export function parseTimeZoneInputToIso(localDateTimeStr: string, timeZone: string): string | null {
  const trimmed = localDateTimeStr.trim();
  if (!trimmed) return null;

  const match = LOCAL_DATETIME_PATTERN.exec(trimmed);
  if (!match) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? trimmed : fallback.toISOString();
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  const safeTz = resolveSafeTimeZone(timeZone);
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);

  const firstOffset = getTimeZoneOffsetMs(targetAsUtcMs, safeTz);
  const firstGuess = targetAsUtcMs - firstOffset;
  const refinedOffset = getTimeZoneOffsetMs(firstGuess, safeTz);
  const refinedUtcMs = targetAsUtcMs - refinedOffset;

  return new Date(refinedUtcMs).toISOString();
}
