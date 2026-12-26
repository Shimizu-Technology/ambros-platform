import { POINTS_PER_PACK, RewardPrice } from "@ambros/current-cards";
import { useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatPoints } from "../lib/points";
import { IconChevron, IconScan } from "../components/Icons";
import { ItemPhoto } from "../components/Media";
import { ScreenState } from "../components/ScreenState";
import { Footer, useOpenJoin, useOpenSignIn } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import { DEMO_RULES_LABEL } from "../data/fixtures";
import { ERROR_COPY, RewardsApiError } from "../lib/rewardsApi";
import type { RewardItem } from "../data/types";
import { ItemFlow } from "../flows/ItemFlow";
import { PrizeFlow } from "../flows/PrizeFlow";
import { RescheduleFlow } from "../flows/RescheduleFlow";
import { drawingStatus, isRaffle, progressTo } from "../lib/ladder";
import { itemsInCategory, shopItems, shownCategories } from "../lib/shop";
import { guamDay, monthDay, monthShort, weekdayMonthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";
import { RewardsHistory } from "./RewardsHistory";

function PointsHeader() {
  const app = useAppState();
  const { goal } = useDrop();
  const openJoin = useOpenJoin();
  const openSignIn = useOpenSignIn();
  // The CGR- code store staff can look a member up by. Read it out at the counter or on a call.
  const memberCode =
    app.session.status === "member" && app.session.kind === "live"
      ? app.session.account.public_reference
      : null;
  if (app.restoringMember || (app.isMember && app.data.status === "loading")) {
    // A returning member: hold the points row's space (same parts, hidden) until the session is
    // back, instead of showing the taller visitor pitch and then swapping (a layout shift). The
    // next goal comes from the catalog, so a member's row waits for that too. The hidden words only
    // make the row wrap like the shortest real one.
    return (
      <div
        className="slim slim-wait"
        key="restoring"
        aria-busy="true"
        data-testid="rewards-restoring"
      >
        <div className="slim-details">
          <span className="slim-n num">{formatPoints(app.isMember ? app.points : 100)}</span>
          <div className="slim-t">
            pts · <b>Top of the ladder</b>
            <div className="bar">
              <i />
            </div>
            <p className="member-code">
              Member code <b className="num">{memberCode ?? "CGR-0000000000"}</b>
            </p>
            <p className="member-code">
              <span className="linkbtn">Texts, email and account</span>
            </p>
          </div>
        </div>
        <span className="btn btn-primary btn-sm">
          <IconScan /> Scan
        </span>
      </div>
    );
  }
  if (!app.isMember) {
    return (
      // Keyed apart from the points row, so the swap after a session restore replaces the row
      // instead of moving its children (a layout shift under a slow phone).
      <div className="slim" key="pitch" data-testid="rewards-pitch">
        <p className="slim-t">
          <b>Join to start earning.</b> 1 twelve-pack ={" "}
          <span className="price-points">{POINTS_PER_PACK} pts.</span>
        </p>
        <div className="slim-acts">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openJoin()}>
            Join, it’s free
          </button>
          <button type="button" className="linkbtn" onClick={openSignIn}>
            Sign in
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="slim" key="points" data-testid="rewards-points">
      <div className="slim-details">
        <span className="slim-n num">{formatPoints(app.points)}</span>
        <div className="slim-t">
          {app.data.status === "ready" ? (
            <>
              pts · <b data-testid="rewards-to-next">{goal.say}</b>
            </>
          ) : (
            "pts"
          )}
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
          ) : (
            // Nothing left to climb to: keep the bar's space, as the row above held it.
            <div className="bar bar-none" />
          )}
          {app.balanceStale ? (
            <p className="zero-note" data-testid="balance-stale">
              Your points may be out of date.{" "}
              <button type="button" className="linkbtn" onClick={app.refreshBalance}>
                Refresh
              </button>
            </p>
          ) : null}
          {app.points === 0 ? (
            <p className="zero-note" data-testid="rewards-zero">
              No points yet. Open Scan and tap “Scan with camera” to get your first{" "}
              {POINTS_PER_PACK}.
            </p>
          ) : null}
          {memberCode ? (
            <p className="member-code" data-testid="member-code">
              Member code <b className="num">{memberCode}</b>
            </p>
          ) : null}
          {memberCode ? (
            <p className="member-code">
              <Link className="linkbtn" to="/rewards/preferences" data-testid="rewards-preferences">
                Texts, email and account
              </Link>
            </p>
          ) : null}
        </div>
      </div>
      <Link className="btn btn-primary btn-sm" to="/scan">
        <IconScan /> Scan
      </Link>
    </div>
  );
}

/** "Your pickups": each code, with Cancel while it's still pending (points come back). */
function PickupRow({ order }: { order: ReturnType<typeof useAppState>["orders"][number] }) {
  const app = useAppState();
  const sheet = useSheet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One tap opens the question; only "Cancel pickup" in it cancels.
  const [confirming, setConfirming] = useState(false);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement | null>(null);
  async function cancel() {
    if (busy) return;
    // Where focus goes once this row is gone: the next pickup's Cancel, else the previous one's,
    // else the "Your pickups" heading, else the page heading. Never left on <body>.
    const li = rowRef.current;
    const candidates = [
      (li?.nextElementSibling as HTMLElement | null)?.querySelector<HTMLElement>(".order-x"),
      (li?.previousElementSibling as HTMLElement | null)?.querySelector<HTMLElement>(".order-x"),
    ];
    setBusy(true);
    setError("");
    try {
      await app.cancelOrder(order.code);
      window.setTimeout(() => {
        const next =
          candidates.find((el) => el?.isConnected) ??
          document.getElementById("h-pk") ??
          document.getElementById("h-ladder");
        next?.focus({ preventScroll: true });
      }, 0);
    } catch (err) {
      if (err instanceof RewardsApiError && err.status === 401) app.endSession();
      setError(
        err instanceof RewardsApiError && err.code === "not_pending"
          ? ERROR_COPY.not_pending
          : err instanceof RewardsApiError && err.code === "visit_started"
            ? ERROR_COPY.visit_started
            : "We couldn’t cancel that pickup. Try again.",
      );
      setBusy(false);
      // Back on this row's Cancel (enabled again), next to the message.
      window.setTimeout(() => cancelButton.current?.focus({ preventScroll: true }), 0);
    }
  }
  return (
    <li ref={rowRef}>
      <div className="draw order" data-testid={`order-${order.code}`}>
        <ItemPhoto item={order.item} className="draw-ph" />
        <span className="draw-m">
          <b>
            {order.item.name}
            {order.size ? ` · ${order.size}` : ""}
          </b>
          <span>
            {order.storeName} · {order.dayLabel}, {order.windowLabel}
          </span>
          {order.storeAddress ? (
            <span className="order-hold" data-testid={`order-address-${order.code}`}>
              {order.storeAddress}
            </span>
          ) : null}
          {order.visitMissed ? (
            // Slice R4, the "hold" rule: a missed visit keeps its points (a prize, its place); the
            // store books a new time or closes it.
            <span className="order-hold" data-testid={`order-missed-${order.code}`}>
              {order.prize
                ? "You missed this time. Ask the store to book a new time for your prize."
                : "You missed this time. Your points are held: ask the store to book a new time."}
            </span>
          ) : app.data.catalog.holdMissed ? (
            // Under the hold rule nothing expires on its own, so there's no "held until" date.
            <span className="order-hold" data-testid={`order-hold-${order.code}`}>
              Bring a photo ID.
            </span>
          ) : order.expiresAt && !Number.isNaN(Date.parse(order.expiresAt)) ? (
            <span className="order-hold" data-testid={`order-hold-${order.code}`}>
              Bring a photo ID. Held until {monthDay(Date.parse(order.expiresAt))}.
            </span>
          ) : null}
          {order.prize ? <span className="order-hold">Drawing prize · free</span> : null}
          {error ? (
            <span className="msg" role="alert">
              {error}
            </span>
          ) : null}
        </span>
        <span className="num order-code">{order.code}</span>
        {(order.reschedulable && !order.prize && order.storeId) || order.cancellable ? (
          <span className="order-acts">
            {order.reschedulable && !order.prize && order.storeId ? (
              <button
                type="button"
                className="order-x"
                onClick={() => sheet.open(<RescheduleFlow order={order} />, "Change pickup time")}
                disabled={busy}
                aria-label={`Change the time for pickup ${order.code}`}
                data-testid={`order-reschedule-${order.code}`}
              >
                Change time
              </button>
            ) : null}
            {order.cancellable ? (
              <button
                ref={cancelButton}
                type="button"
                className="order-x"
                onClick={() => setConfirming(true)}
                disabled={busy}
                aria-label={`Cancel pickup ${order.code}`}
                aria-haspopup="dialog"
              >
                Cancel
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      {confirming ? (
        <ConfirmDialog
          title="Cancel this pickup?"
          message={
            order.prize
              ? `Your ${order.item.name} prize stays yours until the claim date. Book a new time from the “You won” card.`
              : `Your ${order.item.name}${order.size ? ` (${order.size})` : ""} goes back to the shop and your points come back. If you still want it, you’ll need to redeem it again.`
          }
          confirmLabel="Cancel pickup"
          cancelLabel="Keep my pickup"
          // The question closes on yes; the row's Cancel shows the wait and any error.
          onConfirm={() => {
            setConfirming(false);
            void cancel();
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </li>
  );
}

/** "You won" (slice D1): the member's own drawing wins, until they're picked up. */
function WinsSection() {
  const app = useAppState();
  const sheet = useSheet();
  const shown = app.wins.filter((w) => w.status !== "collected");
  if (!shown.length) return null;
  return (
    <section className="rs" aria-labelledby="h-won">
      <div className="sh-row">
        <h2 className="sh" id="h-won">
          You won
        </h2>
      </div>
      <ul className="wins" data-testid="wins">
        {shown.map((win) => {
          const by = Date.parse(win.claimBy);
          return (
            <li key={win.id} className="win-card" data-testid={`win-${win.id}`}>
              <h3>You won the {win.itemTitle} drawing!</h3>
              {win.status === "choose_pickup" ? (
                <>
                  <p>
                    Choose a store, day and time to pick up your prize
                    {Number.isNaN(by) ? "" : ` by ${monthDay(by)}`}. Bring a 21+ photo ID.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => sheet.open(<PrizeFlow win={win} />, "Your prize")}
                  >
                    Choose a pickup
                  </button>
                </>
              ) : win.status === "booked" ? (
                <p>
                  Your pickup is booked{win.pickupCode ? ` (code ${win.pickupCode})` : ""}. It’s in
                  Your pickups below.
                </p>
              ) : (
                <p>
                  The time to book this pickup has ended. Contact Current Guam if you think that’s
                  wrong.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Rung({ item, dropBadge }: { item: RewardItem; dropBadge: string | null }) {
  const app = useAppState();
  const { goal } = useDrop();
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
      <ItemPhoto item={item} className="rc-ph" />
      <span className="rc-tx">
        <span className="rc-n">
          <RewardPrice points={formatPoints(item.points)} />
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

/**
 * The heading, Join and the points row don't need the catalog, so they show while it loads, and
 * stay the same elements when it arrives or fails: an early tap or an open Join keeps its place
 * (p3.02).
 */
export function RewardsScreen() {
  const { data, reload } = useAppState();
  return (
    <div className="wrap rew rew-a">
      <header className="rew-hd">
        <h1 className="dh" id="h-ladder" tabIndex={-1}>
          The ladder
        </h1>
        <p className="line">Save points, then trade them for gear.</p>
        <PointsHeader />
      </header>
      {data.status === "loading" ? (
        <div aria-busy="true" data-testid="screen-loading">
          <div className="sk" />
          <div className="sk" />
        </div>
      ) : data.status === "error" ? (
        <ScreenState status="error" onRetry={reload} section />
      ) : (
        <RewardsLists />
      )}
    </div>
  );
}

function RewardsLists() {
  const app = useAppState();
  const memberRef =
    app.session.status === "member" && app.session.kind === "live"
      ? app.session.account.public_reference
      : null;
  const { rungs, hero, goal, now } = useDrop();
  const sheet = useSheet();

  const drop = hero.kind === "drop" ? hero : null;
  const raffles = app.data.catalog.raffleIds
    .map((id) => app.itemById(id))
    .filter((i): i is RewardItem => Boolean(i));
  const drawItem = drop?.drop.drawItemId ? app.itemById(drop.drop.drawItemId) : undefined;
  if (drawItem) raffles.push(drawItem);
  raffles.sort((a, b) => Date.parse(a.drawAt ?? "") - Date.parse(b.drawAt ?? ""));
  const all = shopItems(app.data.catalog, app.data.promotions.pastDrops);
  const cats = shownCategories(app.data.catalog, all);

  return (
    <>
      <section className="rs rs-first" aria-label="Rewards ladder">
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
              <li
                key={item.id}
                style={{ "--step": step, "--remaining": remaining } as CSSProperties}
              >
                <Rung item={item} dropBadge={badge} />
              </li>
            );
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

      {/* Two columns on desktop only when there are drawings to fill the first one. */}
      <div className={raffles.length ? "a-two" : undefined} data-testid="rewards-lists">
        {raffles.length ? (
          <section className="rs" aria-labelledby="h-dr">
            <div className="sh-row">
              <h2 className="sh" id="h-dr">
                Prize drawings
              </h2>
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
            {__DEMO_CONTENT__ && raffles.some((r) => drawingStatus(r, now) === "demo") ? (
              <p className="demo-note" data-testid="raffle-rules-note">
                {DEMO_RULES_LABEL}. Draw dates are demo dates.
              </p>
            ) : null}
          </section>
        ) : null}

        <div>
          <WinsSection />
          {app.ordersStatus === "loading" && !app.orders.length ? (
            <p className="fine" role="status" data-testid="pickups-loading">
              Loading your pickups…
            </p>
          ) : null}
          {app.ordersStatus === "error" ? (
            <p className="msg" role="alert" data-testid="pickups-error">
              We couldn’t load your pickups.{" "}
              <button type="button" className="linkbtn" onClick={app.retryOrders}>
                Try again
              </button>
            </p>
          ) : null}
          {app.orders.length ? (
            <section className="rs" aria-labelledby="h-pk">
              <div className="sh-row">
                <h2 className="sh" id="h-pk" tabIndex={-1}>
                  Your pickups
                </h2>
              </div>
              <ul className="draws" data-testid="pickups">
                {app.orders.map((o) => (
                  <PickupRow key={o.code} order={o} />
                ))}
              </ul>
            </section>
          ) : null}
          {/* Keyed by member: a shared phone never shows one member's history to the next. */}
          <RewardsHistory key={memberRef ?? "none"} />
          {cats.length ? (
            <section className="rs" aria-labelledby="h-sa">
              <div className="sh-row">
                <h2 className="sh" id="h-sa">
                  Shop all
                </h2>
                <span className="k">{all.length} items</span>
              </div>
              <ul className="cat-rows" data-testid="shop-categories">
                {cats.map((c) => (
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
          ) : null}
        </div>
      </div>
      <Footer />
    </>
  );
}
