import type { AdminMemberRedemption, MemberLookupInput } from "../types/admin";
import { guamDay, guamTime } from "./rewardPickups";

/**
 * Members (slice M1): what the one lookup box was given. A member code starts "CGR", a pickup
 * code is "CG-" and six letters or digits (or just the six), and anything made of digits, spaces,
 * dashes, dots, brackets and a leading + is a phone number. The API checks each one again and
 * only ever matches the whole thing.
 */
export function classifyLookup(raw: string): MemberLookupInput | null {
  const text = raw.trim();
  if (!text) return null;
  const tidy = text
    .replace(/[\s–—]/g, "")
    .replace(/_/g, "-")
    .toUpperCase();
  if (/^CGR-?[A-Z0-9]{10}$/.test(tidy)) return { member_code: tidy };
  if (/^(CG-?)?[A-Z0-9]{6}$/.test(tidy)) return { pickup_code: tidy };
  if (/^\+?[\d\s().-]+$/.test(text) && text.replace(/\D/g, "").length >= 10) return { phone: text };
  return null;
}

export const LOOKUP_HELP =
  "Type the whole phone number, a member code like CGR-7K3QXM2P9A, or a pickup code like CG-7K3QXM.";

/** "+10", "−30" (a real minus sign). */
export function signedPoints(points: number): string {
  return points > 0 ? `+${points}` : `−${Math.abs(points)}`;
}

/** "Member since Dec 2026" in Guam time. */
export function memberSince(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    month: "short",
    year: "numeric",
  }).format(date);
  return `Member since ${month}`;
}

/** What happened to a pickup or entry, in order, in plain words and Guam time. */
export function redemptionTimeline(r: AdminMemberRedemption): string[] {
  const out = [`Booked ${guamTime(r.created_at)}`];
  if (r.kind === "pickup" && r.pickup_date) {
    out.push(
      `Pickup ${guamDay(r.pickup_date)}${r.pickup_window_label ? `, ${r.pickup_window_label}` : ""}${
        r.pickup_store ? ` at ${r.pickup_store.name}` : ""
      }`,
    );
  }
  if (r.collected_at)
    out.push(
      `Picked up ${guamTime(r.collected_at)}${r.collected_by ? ` by ${r.collected_by}` : ""}`,
    );
  if (r.no_show_at)
    out.push(`No-show ${guamTime(r.no_show_at)}${r.no_show_by ? ` by ${r.no_show_by}` : ""}`);
  if (r.cancelled_at) {
    const who =
      r.cancel_source === "consumer"
        ? " by the member"
        : r.cancelled_by
          ? ` by ${r.cancelled_by}`
          : " by staff";
    out.push(`Cancelled ${guamTime(r.cancelled_at)}${who}`);
  }
  if (r.expired_at) out.push(`Expired ${guamTime(r.expired_at)}, nobody picked it up`);
  if (r.status === "pending_pickup" && r.expires_at)
    out.push(`Held until ${guamTime(r.expires_at)}`);
  return out;
}
