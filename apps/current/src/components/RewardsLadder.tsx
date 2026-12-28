import { RewardPrice } from "@ambros/current-cards";
import type { CSSProperties } from "react";
import type { RewardItem } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { isRaffle } from "../lib/ladder";
import { featuredSize, rungSize } from "../lib/photo";
import { formatPoints } from "../lib/points";
import { useAppState } from "../state/AppState";
import type { DropView } from "../state/useDrop";
import { ItemPhoto } from "./Media";
import { useSheet } from "./Sheet";

function Rung({
  item,
  dropBadge,
  featured,
  goal,
}: {
  item: RewardItem;
  dropBadge: string | null;
  featured: boolean;
  goal: DropView["goal"];
}) {
  const app = useAppState();
  const sheet = useSheet();
  const raffle = isRaffle(item);
  const soldOut = item.soldOut === true;
  const canGet = app.isMember && !raffle && !soldOut && app.points >= item.points;
  let marker: string | null = null;
  if (dropBadge) marker = dropBadge;
  else if (soldOut) marker = "Out of stock";
  else if (canGet) marker = "You can get it";
  else if (app.isMember && goal.goal?.id === item.id)
    marker = `${formatPoints(goal.remaining)} to go`;
  return (
    <button
      type="button"
      className={`rc${canGet ? " ok" : ""}${soldOut ? " out" : ""}`}
      onClick={() => sheet.open(<ItemFlow itemId={item.id} />, item.name)}
      data-testid={`rung-${item.id}`}
      data-can-get={canGet ? "true" : "false"}
      data-sold-out={soldOut ? "true" : undefined}
    >
      <ItemPhoto item={item} className="rc-ph" drawn={featured ? featuredSize : rungSize} />
      <span className="rc-tx">
        <span className="rc-n">
          <RewardPrice
            pointsPerPack={app.data.catalog.pointsPerPack}
            points={formatPoints(item.points)}
          />
        </span>
        <span className="rc-name">{raffle ? "One drawing entry" : item.name}</span>
        {marker ? (
          <span
            className={`mk${dropBadge ? " mk-drop" : soldOut ? " mk-out" : canGet ? " mk-ok" : ""}`}
          >
            {marker}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function RewardsLadder({
  rungs,
  hero,
  goal,
  featured,
}: Pick<DropView, "rungs" | "hero" | "goal"> & { featured?: RewardItem }) {
  const app = useAppState();
  const drop = hero.kind === "drop" ? hero : null;
  return (
    <ol className="lad-a" data-testid="ladder">
      {rungs.map((item, index) => {
        const isDropRung = drop && drop.drop.leadItemId === item.id;
        const toGo =
          app.isMember && goal.goal?.id === item.id
            ? ` · ${formatPoints(goal.remaining)} to go`
            : "";
        const badge = isDropRung
          ? drop.phase === "live"
            ? `Drop · ${drop.drop.stockLeft} left`
            : `Drop${toGo}`
          : null;
        // Keep long catalogs from stepping beyond the width of a phone.
        const step = Math.min(index, 5);
        const remaining = Math.min(rungs.length - 1, 5) - step;
        return (
          <li key={item.id} style={{ "--step": step, "--remaining": remaining } as CSSProperties}>
            <Rung item={item} goal={goal} dropBadge={badge} featured={item === featured} />
          </li>
        );
      })}
    </ol>
  );
}
