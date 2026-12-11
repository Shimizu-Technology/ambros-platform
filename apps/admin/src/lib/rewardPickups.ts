import type { AdminRewardItem, AdminRewardRedemptionStatus, AdminStaffPhoto } from "../types/admin";
import { currentMediaUrl } from "./siteLinks";

// Slice R5 ("who got what"): the plain words and Guam times the Pickups list, the pick list, the
// pickup desk and the item list share.

const GUAM = "Pacific/Guam";

/** Where the Rewards stock is kept and sent from. */
export const WAREHOUSE = "Harmon";

export type ChipTone = "neutral" | "success" | "warning" | "danger";

/** Each status in plain words, in the order the chips show. */
export const STATUS_CHIPS: { value: AdminRewardRedemptionStatus; label: string; tone: ChipTone }[] =
  [
    { value: "pending_pickup", label: "Waiting", tone: "warning" },
    { value: "fulfilled", label: "Picked up", tone: "success" },
    { value: "no_show", label: "No-show, points refunded", tone: "danger" },
    { value: "cancelled", label: "Cancelled", tone: "neutral" },
    { value: "expired", label: "Expired", tone: "neutral" },
    { value: "entered", label: "Drawing entry", tone: "neutral" },
  ];

export function statusChip(status: AdminRewardRedemptionStatus) {
  return STATUS_CHIPS.find((chip) => chip.value === status) ?? STATUS_CHIPS[3]!;
}

/** "Dec 12, 3:04 PM" in Guam time, or "" for a missing or unreadable time. */
export function guamTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  // Built from parts: browsers join date and time differently ("Dec 12, 8:15 AM" in Chrome,
  // "Dec 12 at 8:15 AM" in Safari), and every screen and printout should read the same.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("month")} ${part("day")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()}`;
}

/** "Sat, Dec 12" for a YYYY-MM-DD Guam day (the date itself, no time zone shift). */
export function guamDay(day: string | null | undefined): string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

/** "Dec 12" in Guam time. */
export function guamShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: GUAM,
    month: "short",
    day: "numeric",
  }).format(date);
}

/** The pickup desk's badge: whether the warehouse has sent the item to this store yet. */
export function sentBadgeText(dispatchedAt: string | null | undefined): string {
  const day = guamShortDate(dispatchedAt);
  return day ? `Sent from ${WAREHOUSE} ${day}` : `Not sent from ${WAREHOUSE} yet`;
}

/** Where an item photo loads from: a chosen photo, else an older path on Current's site. */
export function photoSrc(
  image: AdminStaffPhoto | null | undefined,
  platformMode?: string | null,
): string | null {
  if (!image) return null;
  return image.url ?? (image.path ? currentMediaUrl(image.path, platformMode) : null);
}

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/**
 * The item list's activity line: "12 redeemed · 3 waiting for pickup" on merch, and
 * "Draw Dec 20 · 148 entries" on a prize drawing. Null when the list didn't send counts.
 */
export function activityWords(
  item: Pick<AdminRewardItem, "kind" | "draw_at" | "activity">,
): string | null {
  const activity = item.activity;
  if (item.kind === "raffle") {
    const parts: string[] = [];
    const draw = guamShortDate(item.draw_at);
    parts.push(draw ? `Draw ${draw}` : "No draw date");
    if (activity) {
      parts.push(plural(activity.entries, "entry", "entries"));
      if (activity.entrants > 0) parts.push(plural(activity.entrants, "member", "members"));
    }
    return parts.join(" · ");
  }
  if (!activity) return null;
  const n = (count: number) => count.toLocaleString("en-US");
  return `${n(activity.redeemed)} redeemed · ${n(activity.waiting)} waiting for pickup`;
}

/** A member code as staff type it, tidied: "cgr-ab12cd34ef " -> "CGR-AB12CD34EF". */
export function tidyMemberCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

/** True for a whole member code: "CGR-" and ten letters or digits. */
export function isMemberCode(code: string): boolean {
  return /^CGR-[A-Z0-9]{10}$/.test(code);
}
