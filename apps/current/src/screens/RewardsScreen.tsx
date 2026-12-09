import { Link } from "react-router-dom";
import { IconChevron, IconScan } from "../components/Icons";
import { ItemPhoto } from "../components/Media";
import { ScreenState } from "../components/ScreenState";
import { Footer, useOpenJoin } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import { DEMO_RULES_LABEL } from "../data/fixtures";
import type { RewardItem } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { isRaffle, progressTo } from "../lib/ladder";
import { shopItems, itemsInCategory } from "../lib/shop";
import { guamDay, monthShort, weekdayMonthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";

function PointsHeader() {
  const app = useAppState();
  const { goal } = useDrop();
  const openJoin = useOpenJoin();
  if (!app.isMember) {
    return (
      <div className="slim" data-testid="rewards-pitch">
        <p className="slim-t">
          <b>Join to start earning.</b> 1 twelve-pack = 10 pts.
        </p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openJoin()}>
          Join, it’s free
        </button>
      </div>
    );
  }
  return (
    <div className="slim" data-testid="rewards-points">
      <span className="slim-n num">{app.points}</span>
      <div className="slim-t">
        pts · <b data-testid="rewards-to-next">{goal.say}</b>
        {goal.goal ? (
          <div
            className="bar"
            role="progressbar"
            aria-label={`Progress to the ${goal.goal.shortName}`}
            aria-valuemin={0}
            aria-valuemax={goal.goal.points}
            aria-valuenow={app.points}
          >
            <i style={{ transform: `scaleX(${progressTo(app.points, goal.goal)})` }} />
          </div>
        ) : null}
      </div>
      <Link className="btn btn-primary btn-sm" to="/scan">
        <IconScan /> Scan
      </Link>
    </div>
  );
}

function Rung({ item, dropBadge }: { item: RewardItem; dropBadge: string | null }) {
  const app = useAppState();
  const { goal } = useDrop();
  const sheet = useSheet();
  const raffle = isRaffle(item);
  const canGet = app.isMember && !raffle && app.points >= item.points;
  let marker: string | null = null;
  if (dropBadge) marker = dropBadge;
  else if (canGet) marker = "You can get it";
  else if (app.isMember && goal.goal?.id === item.id) marker = `${goal.remaining} to go`;
  return (
    <li>
      <button
        type="button"
        className={`rc${canGet ? " ok" : ""}`}
        onClick={() => sheet.open(<ItemFlow itemId={item.id} />, item.name)}
        data-testid={`rung-${item.id}`}
        data-can-get={canGet ? "true" : "false"}
      >
        <ItemPhoto item={item} className="rc-ph">
          {marker ? (
            <span className={`mk${dropBadge ? " mk-drop" : canGet ? " mk-ok" : ""}`}>{marker}</span>
          ) : null}
        </ItemPhoto>
        <span className="rc-tx">
          <span className="rc-n">
            <b className="num">{item.points}</b> pts
          </span>
          <span className="rc-name">{raffle ? "One raffle entry" : item.name}</span>
        </span>
      </button>
    </li>
  );
}

export function RewardsScreen() {
  const app = useAppState();
  const { rungs, hero, goal } = useDrop();
  const sheet = useSheet();
  if (app.data.status !== "ready")
    return <ScreenState status={app.data.status} onRetry={app.reload} />;

  const drop = hero.kind === "drop" ? hero : null;
  const raffles = app.data.catalog.raffleIds
    .map((id) => app.itemById(id))
    .filter((i): i is RewardItem => Boolean(i));
  const drawItem = drop?.drop.drawItemId ? app.itemById(drop.drop.drawItemId) : undefined;
  if (drawItem) raffles.push(drawItem);
  raffles.sort((a, b) => Date.parse(a.drawAt ?? "") - Date.parse(b.drawAt ?? ""));
  const all = shopItems(app.data.catalog, app.data.promotions.pastDrops);

  return (
    <div className="wrap rew rew-a">
      <header className="rew-hd">
        <h1 className="dh">The ladder</h1>
        <p className="line">Every rung is real merch. Climb at your own pace.</p>
        <PointsHeader />
      </header>

      <section className="rs rs-first" aria-label="Rewards ladder">
        <ol className={`lad-a${rungs.length % 2 ? " odd" : ""}`} data-testid="ladder">
          {rungs.map((item) => {
            const isDropRung = drop && drop.drop.leadItemId === item.id;
            const toGo =
              app.isMember && goal.goal?.id === item.id ? ` · ${goal.remaining} to go` : "";
            const badge = isDropRung
              ? drop.phase === "live"
                ? `Drop · ${drop.drop.stockLeft} left`
                : `Drop${toGo}`
              : null;
            return <Rung key={item.id} item={item} dropBadge={badge} />;
          })}
        </ol>
        {drop ? (
          <p className="fine lad-note">
            The {app.itemById(drop.drop.leadItemId)?.shortName ?? "drop item"} is Drop{" "}
            {drop.drop.number}: {drop.drop.perMemberLimit} per member,{" "}
            {drop.phase === "live"
              ? `${drop.drop.stockLeft} left.`
              : "redeemable once it goes live."}
          </p>
        ) : null}
      </section>

      <div className="a-two">
        <section className="rs" aria-labelledby="h-dr">
          <div className="sh-row">
            <h2 className="sh" id="h-dr">
              Raffles
            </h2>
            <span className="k">20 pts an entry</span>
          </div>
          <ul className="draws">
            {raffles.map((item) => {
              const at = item.drawAt ? Date.parse(item.drawAt) : NaN;
              const n = app.entries[item.id] ?? 0;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="draw"
                    onClick={() => sheet.open(<ItemFlow itemId={item.id} />, item.name)}
                  >
                    <span className="draw-d">
                      <span>{Number.isNaN(at) ? "" : monthShort(at)}</span>
                      <b className="num">{Number.isNaN(at) ? "" : guamDay(at).day}</b>
                    </span>
                    <ItemPhoto item={item} className="draw-ph" />
                    <span className="draw-m">
                      <b>
                        {item.name}
                        {item.category === "drop" ? " · drop draw" : ""}
                      </b>
                      <span>
                        Drawn {Number.isNaN(at) ? "soon" : weekdayMonthDay(at)}
                        {n ? ` · You have ${n} ${n > 1 ? "entries" : "entry"}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="demo-note" data-testid="raffle-rules-note">
            {DEMO_RULES_LABEL}. Draw dates are demo dates.
          </p>
        </section>

        <div>
          {app.orders.length ? (
            <section className="rs" aria-labelledby="h-pk">
              <div className="sh-row">
                <h2 className="sh" id="h-pk">
                  Your pickups
                </h2>
              </div>
              <ul className="draws">
                {app.orders.map((o) => (
                  <li key={o.code}>
                    <div className="draw order">
                      <ItemPhoto item={o.item} className="draw-ph" />
                      <span className="draw-m">
                        <b>
                          {o.item.name}
                          {o.size ? ` · ${o.size}` : ""}
                        </b>
                        <span>
                          {o.storeName} · {o.dayLabel}, {o.windowLabel}
                        </span>
                      </span>
                      <span className="num order-code">{o.code}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className="rs" aria-labelledby="h-sa">
            <div className="sh-row">
              <h2 className="sh" id="h-sa">
                Shop all
              </h2>
              <span className="k">{all.length} items</span>
            </div>
            <ul className="cat-rows" data-testid="shop-categories">
              {app.data.catalog.categories.map((c) => (
                <li key={c.id}>
                  <Link className="cat" to={`/rewards/shop/${c.id}`}>
                    <b>{c.label}</b>
                    <span className="c num">{itemsInCategory(all, c.id).length}</span>
                    <IconChevron />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      <Footer />
    </div>
  );
}
