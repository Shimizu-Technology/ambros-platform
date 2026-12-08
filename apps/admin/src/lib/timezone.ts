const FALLBACK_TIMEZONE = "Pacific/Guam";

function extractDateTimeParts(
  date: Date,
  timeZone: string,
): { year: string; month: string; day: string; hour: string; minute: string; second: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  const rawHour = map.hour ?? "00";
  const hour = rawHour === "24" ? "00" : rawHour;

  return {
    year: map.year ?? "1970",
    month: map.month ?? "01",
    day: map.day ?? "01",
    hour,
    minute: map.minute ?? "00",
    second: map.second ?? "00",
  };
}

function getTimeZoneOffsetMs(utcDate: Date, timeZone: string): number {
  const parts = extractDateTimeParts(utcDate, timeZone);
  const asUtcMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtcMs - utcDate.getTime();
}

export function formatIsoForTimeZoneInput(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const tz = timeZone.trim() || FALLBACK_TIMEZONE;
  try {
    const parts = extractDateTimeParts(date, tz);
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  } catch {
    const parts = extractDateTimeParts(date, FALLBACK_TIMEZONE);
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  }
}

export function parseTimeZoneInputToIso(localVal: string, timeZone: string): string | null {
  const trimmed = localVal.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return trimmed;

  const [, y, mo, d, h, mi, s = "00"] = match;
  const wallUtcGuessMs = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s),
  );

  const tz = timeZone.trim() || FALLBACK_TIMEZONE;
  try {
    const offset1 = getTimeZoneOffsetMs(new Date(wallUtcGuessMs), tz);
    const candidate1 = wallUtcGuessMs - offset1;
    const offset2 = getTimeZoneOffsetMs(new Date(candidate1), tz);
    return new Date(wallUtcGuessMs - offset2).toISOString();
  } catch {
    return trimmed;
  }
}

export function formatIsoForDisplayInTimeZone(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const tz = timeZone.trim() || FALLBACK_TIMEZONE;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
