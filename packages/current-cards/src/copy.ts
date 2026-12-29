// Words shared by Current Guam's item sheet and the admin preview (@ambros/current-cards).

/** The catalog's optional display estimate. Actual awards come from the claim response. */
export function packsTo(points: number, rate: number | null | undefined): number | null {
  if (!rate || !Number.isSafeInteger(rate) || rate < 0) return null;
  return Math.max(0, Math.ceil(points / rate));
}

/** Count whole packs from zero, independent of the member’s current balance. */
export function packBalanceText(points: number, rate: number | null | undefined): string | null {
  const packs = packsTo(points, rate);
  if (packs === null || !rate) return null;
  const earned = packs * rate;
  const left = earned - points;
  if (!left)
    return `${packs.toLocaleString("en-US")} ${packs === 1 ? "pack" : "packs"} if you're starting from zero.`;
  return `From zero, ${packs} ${packs === 1 ? "pack earns" : "packs earn"} ${earned.toLocaleString("en-US")} pts. You’ll have ${left} ${left === 1 ? "pt" : "pts"} left.`;
}

/** Spec §3: a pickup is held 7 days past its window; expiry or cancel refunds the points. */
export const PICKUP_HOLD =
  "We hold it for 7 days after your pickup window. If it expires or you cancel, your points come back.";

/**
 * Slice R4, the optional "hold" visit rule (off unless staff turn it on): a missed visit keeps its
 * points until the store books a new time or gives them back, so nothing expires on its own.
 */
export const PICKUP_HOLD_MISSED =
  "If you miss your time, we keep your points and the store books you a new one. If you cancel before your time, your points come back.";

/** The pickup hold sentence for the visit rule in force. */
export function pickupHoldText(holdMissed?: boolean): string {
  return holdMissed ? PICKUP_HOLD_MISSED : PICKUP_HOLD;
}

/** "Sat, Dec 19" in Guam time. */
export function drawDateLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(at);
}

/** The small line above a shop item's name. Drops have their own (apps/current ItemFlow). */
export function shopItemKicker({
  drawing,
  drawWhen,
  isNew,
}: {
  drawing: boolean;
  drawWhen: string;
  isNew?: boolean;
}): string {
  if (drawing) return drawWhen ? `Prize drawing · drawn ${drawWhen}` : "Prize drawing";
  return isNew ? "Featured" : "Rewards";
}

export function memberLimitText(limit?: number | null): string {
  return typeof limit === "number" && Number.isInteger(limit) && limit > 0
    ? `Limit ${limit} per member`
    : "";
}

/**
 * The sentence block under a shop item's points: the staff description, then how pickup works
 * (merch) or how the drawing works. Plain text only; the API refuses HTML in descriptions.
 */
export function shopItemText({
  drawing,
  description,
  drawWhen,
  demo,
  storeCount,
  perMemberLimit,
  holdMissed,
}: {
  drawing: boolean;
  description?: string | null;
  drawWhen: string;
  /** A demo drawing: its date is marked "(demo date)". */
  demo?: boolean;
  /** Stores taking pickups now; null when it isn't known (the sentence leaves the number out). */
  storeCount: number | null;
  perMemberLimit?: number | null;
  /** Slice R4: the "hold" visit rule is on (missed visits keep their points). */
  holdMissed?: boolean;
}): string {
  const lead = description?.trim() ? `${description.trim()} ` : "";
  if (drawing) {
    const when = drawWhen ? ` Winners are drawn ${drawWhen}${demo ? " (demo date)" : ""}.` : "";
    const limit =
      typeof perMemberLimit === "number" && Number.isInteger(perMemberLimit) && perMemberLimit > 0
        ? ` Up to ${perMemberLimit} ${perMemberLimit === 1 ? "entry" : "entries"} per person.`
        : "";
    return `${lead}One entry in a prize drawing. You’re not buying the item.${limit}${when} Winners are told here in Rewards (and by email if they gave one) and pick up at a store with ID.`;
  }
  const limit = memberLimitText(perMemberLimit);
  return `${limit ? `${limit}. ` : ""}${lead}${
    storeCount === 0
      ? "Pickup isn’t available right now."
      : `Pick it up at ${storeCount === null ? "a store" : `one of ${storeCount} stores`}. Bring a valid 21+ photo ID and your pickup code. ${pickupHoldText(holdMissed)}`
  }`;
}
