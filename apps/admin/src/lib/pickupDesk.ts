import type { PickupDeskLookup, PickupDeskPickup } from "../types/admin";

// Words and parsing for the Rewards pickup desk (RewardsPickupView), in Guam time.
const GUAM = "Pacific/Guam";

/** What the person typed: a code or reference (has letters, or is short), else a phone number. */
export function classifySearch(input: string): Omit<PickupDeskLookup, "storeId"> | null {
  const text = input.trim();
  if (!text) return null;
  if (/[a-z]/i.test(text)) return { code: text };
  const digits = text.replace(/\D/g, "");
  if (digits.length <= 6) return { code: text };
  return { phone: text };
}

const dayKey = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: GUAM,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

/** "2:14 PM" today, "Dec 9 at 2:14 PM" another day (Guam time). */
export function whenWords(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "earlier";
  const at = new Date(iso);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  if (dayKey(at) === dayKey(now)) return `at ${clock}`;
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    month: "short",
    day: "numeric",
  }).format(at);
  return `on ${day} at ${clock}`;
}

/** "Thu, Dec 10" from a YYYY-MM-DD date. */
export function dayWords(date: string | null) {
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function shortDay(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

/**
 * The plain sentence for a pickup that is no longer waiting. `own`: this screen just collected it.
 */
export function closedSentence(
  pickup: PickupDeskPickup,
  { own = false }: { own?: boolean } = {},
): string | null {
  switch (pickup.status) {
    case "fulfilled":
      // "Collected" right after this device handed it over; "Already collected" when it was
      // done before (another device, or earlier).
      return `${own ? "Collected" : "Already collected"} ${whenWords(pickup.collected_at)} by ${
        pickup.collected_by ?? "a staff member"
      }.`;
    case "no_show":
      return `Marked as a no-show ${whenWords(pickup.no_show_at)}${
        pickup.no_show_by ? ` by ${pickup.no_show_by}` : ""
      }. The points went back to the member.`;
    case "expired":
      return "Expired. The points went back to the member.";
    case "cancelled":
      return "Cancelled. The points went back to the member.";
    default:
      return null;
  }
}
