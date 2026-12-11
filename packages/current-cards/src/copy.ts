// Words shared by Current Guam's item sheet and the admin preview (@ambros/current-cards).

/** Spec §3: a pickup is held 7 days past its window; expiry or cancel refunds the points. */
export const PICKUP_HOLD =
  "We hold it for 7 days after your pickup window. If it expires or you cancel, your points come back.";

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
  return isNew ? "New this week" : "Rewards";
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
}: {
  drawing: boolean;
  description?: string | null;
  drawWhen: string;
  /** A demo drawing: its date is marked "(demo date)". */
  demo?: boolean;
  /** Stores taking pickups now; null when it isn't known (the sentence leaves the number out). */
  storeCount: number | null;
  perMemberLimit?: number | null;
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
  return `${lead}${
    storeCount === 0
      ? "Pickup isn’t available right now."
      : `Pick it up at ${storeCount === null ? "a store" : `one of ${storeCount} stores`}. Bring a valid 21+ photo ID and your pickup code. ${PICKUP_HOLD}`
  }`;
}
