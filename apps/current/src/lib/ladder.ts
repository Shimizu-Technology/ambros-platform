import type { Catalog, RewardItem } from "../data/types";
import { formatPoints } from "./points";

export const isRaffle = (item: RewardItem) =>
  item.category === "raffle" || item.category === "drop";

/** Preview APIs send a notice even when the site is built without demo content. */
export function drawingStatus(item: RewardItem, now: number) {
  if (!isRaffle(item)) return null;
  if (item.entriesClosedReason) return item.entriesClosedReason;
  if (item.drawAt && Date.parse(item.drawAt) <= now) return "draw_passed";
  if (item.entriesOpen === false) return "rules_required";
  return __DEMO_CONTENT__ && item.raffleNotice !== null ? "demo" : "live";
}

/**
 * The ladder's rungs in point order: the always-available rungs, plus the drop's lead item while
 * the drop is upcoming or live (it leaves the ladder when the drop is over).
 */
export function ladderRungs(catalog: Catalog, dropLeadId: string | null): RewardItem[] {
  const ids = new Set(catalog.ladderIds);
  if (dropLeadId) ids.add(dropLeadId);
  return catalog.items.filter((i) => ids.has(i.id)).sort((a, b) => a.points - b.points);
}

/** The next merch rung above a balance. Raffle entries are never a goal. */
export function nextRung(points: number, rungs: RewardItem[]): RewardItem | null {
  return (
    rungs.filter((i) => !isRaffle(i) && i.points > points).sort((a, b) => a.points - b.points)[0] ??
    null
  );
}

/** The highest merch rung a balance just crossed, if any. */
export function crossedRung(before: number, after: number, rungs: RewardItem[]): RewardItem | null {
  return (
    rungs
      .filter((i) => !isRaffle(i) && i.points > before && i.points <= after)
      .sort((a, b) => b.points - a.points)[0] ?? null
  );
}

export interface GoalCopy {
  goal: RewardItem | null;
  remaining: number;
  /** "15 to the Fōkai umbrella", "15 away from the drop" or a status when there is no next goal. */
  say: string;
}

/** "N to next" copy. `dropLeadId` names the drop item, which reads "N away from the drop" on the Drop tab. */
export function goalCopy(
  points: number,
  rungs: RewardItem[],
  options: { dropLeadId?: string | null; dropVoice?: boolean; catalogEmpty?: boolean } = {},
): GoalCopy {
  if (options.catalogEmpty ?? !rungs.length) {
    return { goal: null, remaining: 0, say: "Rewards coming soon" };
  }
  const goal = nextRung(points, rungs);
  if (!goal) return { goal: null, remaining: 0, say: "Top of the ladder" };
  const remaining = goal.points - points;
  if (options.dropVoice && options.dropLeadId && goal.id === options.dropLeadId) {
    return { goal, remaining, say: `${formatPoints(remaining)} away from the drop` };
  }
  return { goal, remaining, say: `${formatPoints(remaining)} to the ${goal.shortName}` };
}

/** Progress toward the goal, 0–1. */
export function progressTo(points: number, goal: RewardItem | null): number {
  if (!goal || goal.points <= 0) return 1;
  return Math.max(0, Math.min(1, points / goal.points));
}

export { packsTo } from "@ambros/current-cards";
