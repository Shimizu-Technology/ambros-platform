import { useMemo } from "react";
import { nextRelease, resolveHero, type Hero } from "../lib/dropState";
import { goalCopy, ladderRungs } from "../lib/ladder";
import type { RewardItem } from "../data/types";
import { useAppState, useNow } from "./AppState";

export interface DropView {
  now: number;
  hero: Hero;
  release: ReturnType<typeof nextRelease>;
  /** The drop's lead item id while the drop is upcoming or live. */
  dropLeadId: string | null;
  rungs: RewardItem[];
  goal: ReturnType<typeof goalCopy>;
  /** Drop-tab voice: "15 away from the drop". */
  dropGoal: ReturnType<typeof goalCopy>;
}

/** Shared view of the featured drop, the ladder and the member's next goal. Ticks every second. */
export function useDrop(): DropView {
  const { data, dropOverride, points } = useAppState();
  const now = useNow(1000);
  const hero = resolveHero(data.promotions, now, dropOverride);
  const dropLeadId = hero.kind === "drop" ? hero.drop.leadItemId : null;
  const rungs = useMemo(() => ladderRungs(data.catalog, dropLeadId), [data.catalog, dropLeadId]);
  const catalogEmpty = data.catalog.items.length === 0;
  return {
    now,
    hero,
    release: nextRelease(data.promotions, hero, now),
    dropLeadId,
    rungs,
    goal: goalCopy(points, rungs, { catalogEmpty }),
    dropGoal: goalCopy(points, rungs, { catalogEmpty, dropLeadId, dropVoice: true }),
  };
}
