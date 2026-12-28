import { RewardPrice } from "@ambros/current-cards";
import type { CSSProperties } from "react";
import type { RewardItem } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { isRaffle } from "../lib/ladder";
import { featuredSize, rungSize } from "../lib/photo";
import { formatPoints } from "../lib/points";
import { dropWhenLong } from "../lib/time";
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
  release,
  featured,
}: Pick<DropView, "rungs" | "hero" | "goal" | "release"> & { featured?: RewardItem }) {
  const app = useAppState();
  const drop = hero.kind === "drop" ? hero : null;
  // Cap the offset for long catalogs. The final step is informational, never a points goal.
  const top = Math.min(rungs.length, 6);
  const stepStyle = (index: number) => {
    const step = Math.min(index, top);
    return { "--step": step, "--remaining": top - step } as CSSProperties;
  };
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
        return (
          <li key={item.id} style={stepStyle(index)}>
            <Rung item={item} goal={goal} dropBadge={badge} featured={item === featured} />
          </li>
        );
      })}
      {rungs.length ? (
        <li className="lad-next" style={stepStyle(top)} data-testid="next-drop">
          <strong>{release && release.kind !== "drop" ? "Next promotion" : "Next drop"}</strong>
          {release ? (
            <>
              <span>{release.kind === "drop" ? release.name : release.title}</span>
              <time dateTime={release.startsAt}>{dropWhenLong(Date.parse(release.startsAt))}</time>
            </>
          ) : (
            <span>Date to come.</span>
          )}
        </li>
      ) : null}
    </ol>
  );
}
