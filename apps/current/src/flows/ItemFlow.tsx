import { useCallback, useEffect, useRef, useState } from "react";
import {
  LowStockLine,
  memberLimitText,
  packBalanceText,
  pickupHoldText,
  shopItemKicker,
  shopItemText,
} from "@ambros/current-cards";
import { Link } from "react-router-dom";
import { ItemSheetTop } from "../components/RewardCards";
import { ChipRow } from "../components/ChipRow";
import { formatPoints } from "../lib/points";
import { IconBack, IconBell, IconCheck } from "../components/Icons";
import { itemCardPhoto, ItemPhoto } from "../components/Media";
import { useSheet } from "../components/Sheet";
import { useStepStartsAtTop } from "../components/sheetScroll";
import { DEMO_RULES_LABEL } from "../data/fixtures";
import { randomCode, replayedBookingMessage } from "../data/rewards";
import type { PickupStore, RewardItem } from "../data/types";
import { drawingStatus } from "../lib/ladder";
import { ERROR_COPY, errorCopy, RewardsApiError } from "../lib/rewardsApi";
import { guamMap } from "../lib/guamMap";
import { pickupWhereLine, storeDaysLabel } from "../lib/pickup";
import { pickedDay, useVisitDays, visitDayLabels, windowStillOpen } from "../lib/visitDays";
import { VisitDayOptions, VisitWindowOptions } from "../components/VisitPicker";
import { dropWhenLong, dropWhenShort, weekdayMonthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";
import { JoinFlow } from "./JoinFlow";

type Step = "detail" | "store" | "day" | "window" | "review" | "done" | "raffle-done";
const EMAIL_FORMAT = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Shop refusals worth naming; anything else gets the generic retry line. */
const SHOP_ERRORS = new Set([
  "insufficient_points",
  "out_of_stock",
  "per_member_limit",
  "daily_points_limit",
  "size_required",
  "item_unavailable",
  "invalid_pickup_store",
  "invalid_pickup_day",
  "invalid_pickup_window",
  "visit_too_soon",
  "visit_window_full",
  "invalid_entries",
  "invalid_email",
  "price_changed",
  "item_changed",
  "raffle_closed",
]);
/**
 * Said when we can't tell whether a booking went through (the answer was lost). It never claims
 * the points weren't used; a retry carries the same intent key, so it can't charge twice.
 */
const UNSURE =
  "We couldn’t confirm that went through. Check Your pickups, or try again: a retry won’t charge you twice.";

/** The pickup scheduler: store → day → time → confirm. */
const STEP_COUNT = 4;
function Steps({ n }: { n: number }) {
  return (
    <div className="steps" data-testid="pickup-steps">
      <span className="k">
        Step {n} of {STEP_COUNT}
      </span>
      <i>
        <b style={{ transform: `scaleX(${n / STEP_COUNT})` }} />
      </i>
    </div>
  );
}

function Mini({ item, size }: { item: RewardItem; size: string | null }) {
  return (
    <div className="mini">
      <ItemPhoto item={item} className="mini-ph" />
      <div>
        <b>{item.name}</b>
        <span>
          {formatPoints(item.points)} pts{size ? ` · Size ${size}` : ""}
        </span>
      </div>
    </div>
  );
}

/** Item detail and the redeem flows: pickup (store → day → time → review → code) or a raffle entry. */
export function ItemFlow({ itemId }: { itemId: string }) {
  const app = useAppState();
  const { hero, now } = useDrop();
  const sheet = useSheet();
  const item = app.itemById(itemId);
  const [step, setStep] = useState<Step>("detail");
  useStepStartsAtTop(step);
  const [qty, setQty] = useState(1);
  const [size, setSize] = useState<string | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  // true: queued; false: requested but couldn't be queued; null: unknown (a replayed booking).
  const [receiptQueued, setReceiptQueued] = useState<boolean | null>(null);
  const [receiptAsked, setReceiptAsked] = useState(false);
  // The entries actually submitted (the +/- control can't change a confirmation after the fact).
  const [submittedQty, setSubmittedQty] = useState(1);
  // What was booked, so the confirmation never depends on the (refreshable) store list.
  const [booked, setBooked] = useState<{
    storeName: string;
    dayLong: string;
    windowLabel: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  // One key per confirmation intent: kept across a retry, replaced when any choice changes.
  const intentKey = useRef<string | null>(null);
  useEffect(() => {
    intentKey.current = null;
  }, [itemId, size, storeId, day, windowId, qty]);
  const keyForIntent = () => (intentKey.current ??= `cg${randomCode(22)}`);

  // The chosen store left the list (a refresh after a booking or cancel): start the pickup over
  // from the store step instead of falling through to another screen.
  const storeGone =
    (step === "day" || step === "window" || step === "review") &&
    !app.data.stores.some((s) => s.id === storeId);
  useEffect(() => {
    if (!storeGone) return;
    setStoreId(null);
    setDay(null);
    setWindowId(null);
    setNotice("That store isn’t taking pickups any more. Pick another store.");
    setStep("store");
  }, [storeGone]);

  // Slice R4: the store's open days and times, from the server (the demo works them out).
  const pickupClient = app.pickupClient;
  const visitStore =
    step === "day" || step === "window" || step === "review"
      ? (app.data.stores.find((s) => s.id === storeId) ?? null)
      : null;
  const loadVisits = useCallback(
    (s: PickupStore) => pickupClient.visitDays(s, Date.now()),
    [pickupClient],
  );
  const visits = useVisitDays(loadVisits, visitStore);

  // At the limit by the app's own count (slice M6): re-read the member's pickups once when the
  // item opens, so one staff cancelled meanwhile doesn't keep Redeem off.
  const atLimitOnOpen =
    typeof item?.perMemberLimit === "number" &&
    item.perMemberLimit > 0 &&
    (app.heldCounts[item.id] ?? 0) >= item.perMemberLimit;
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!atLimitOnOpen || refreshedFor.current === itemId) return;
    refreshedFor.current = itemId;
    app.retryOrders();
  }, [atLimitOnOpen, itemId, app]);

  if (!item) {
    return (
      <div className="p-in">
        <h2 className="p-title">Not available</h2>
        <p className="p-text">This item isn’t in the shop any more.</p>
      </div>
    );
  }

  const drawing = drawingStatus(item, now);
  const raffle = drawing !== null;
  const demoRaffle = __DEMO_CONTENT__ && drawing === "demo";
  const demoDate = demoRaffle ? " (demo date)" : "";
  const drop = hero.kind === "drop" ? hero.drop : null;
  const isLead = Boolean(drop && drop.leadItemId === item.id);
  const isDraw = item.category === "drop";
  const live = hero.kind === "drop" && hero.phase === "live";
  const cost = item.points * (raffle ? qty : 1);
  const shortBy = cost - app.points;
  const owned = app.orders.some((o) => o.item.id === item.id);
  // How many more this member may get (slice M6), from the app's own pickups and entries; null
  // when the item has no per-member limit.
  const limit = item.perMemberLimit;
  const limitLeft =
    typeof limit === "number" && Number.isInteger(limit) && limit > 0
      ? limit - (app.heldCounts[item.id] ?? 0)
      : null;
  const store = app.data.stores.find((s) => s.id === storeId) ?? null;
  const pickup = app.pickupClient;
  const windows = store?.windows ?? pickup.windows();
  // The picked time's words, from the open times when loaded (else the store's own list).
  const windowLabelOf = (id: string | null) =>
    pickedDay(visits, day)?.windows.find((w) => w.id === id)?.label ??
    windows.find((w) => w.id === id)?.label ??
    "";
  const hasTimes = (s: PickupStore) => (s.windows ?? pickup.windows()).length > 0;
  // Only the sizes the item really has (no made-up standard run).
  const sizes = item.sizes ?? [];
  const soldOut = item.soldOut === true;
  const liveBooking = pickup.source === "live";
  // No store taking pickups, or no pickup times set in admin: nothing to book (never invented).
  // A sold-out item keeps its own footer (Notify me when it's back) ahead of the no-times one.
  const noStores = !raffle && app.data.stores.length === 0;
  const noWindows = !raffle && !noStores && !app.data.stores.some(hasTimes);

  /**
   * A calm, specific line for a refused booking; ends the session on a 401. A refusal the server
   * confirmed ends this intent (a new key next time); an unknown outcome keeps the key for a safe
   * retry and never says the points weren't used.
   */
  function failure(err: unknown, fallback: string): string {
    if (err instanceof RewardsApiError && err.status > 0) {
      intentKey.current = null;
      if (err.status === 401) {
        app.endSession();
        return ERROR_COPY.invalid_consumer_token;
      }
      if (err.code === "invalid_pickup_day") {
        // The day itself is gone (closed, or out of the booking range): pick a day again.
        visits.reload();
        setDay(null);
        setWindowId(null);
        setNotice(errorCopy(err));
        setStep("day");
        return "";
      }
      if (err.code === "visit_window_full" || err.code === "visit_too_soon") {
        // The time filled up or got too close: show the times as they are now.
        visits.reload();
        setWindowId(null);
        setStep("window");
        return errorCopy(err);
      }
      if (err.code === "invalid_pickup_window") {
        app.refreshCatalog();
        setDay(null);
        setWindowId(null);
        setNotice("Pickup hours changed. Choose a store and time again.");
        setStep("store");
        return "";
      }
      if (err.code === "price_changed" || err.code === "item_changed") app.refreshCatalog();
      if (SHOP_ERRORS.has(err.code)) return errorCopy(err);
      return fallback;
    }
    return UNSURE;
  }
  const openJoin = () => sheet.open(<JoinFlow pending={{ type: "item" }} />, "Join Rewards");

  async function redeem() {
    if (!app.isMember) return openJoin();
    if (app.points < cost || busy) return;
    if (!raffle) {
      setStep("store");
      return;
    }
    setError("");
    setBusy(true);
    // A balance ticket (as for claims): an answer for a member who has since signed out (or a
    // different member) changes nothing here, and overlapping balance changes reconcile with /me.
    const ticket = app.startClaim();
    const entries = qty;
    try {
      const res = await pickup.enterRaffle(item!.id, entries, {
        expectedPoints: item!.points * entries,
        requestKey: keyForIntent(),
      });
      if (!app.claimIsCurrent(ticket)) return;
      intentKey.current = null;
      setSubmittedQty(entries);
      app.addEntries(item!.id, entries, res.confirmationCode);
      if (res.balance !== null) app.setClaimBalance(ticket, res.balance);
      else app.addPoints(-item!.points * entries);
      setCode(res.confirmationCode);
      setStep("raffle-done");
    } catch (err) {
      if (!app.claimIsCurrent(ticket)) return;
      setError(
        failure(err, "We couldn’t enter you in the draw. Your points weren’t used. Try again."),
      );
    } finally {
      app.finishClaim(ticket);
      setBusy(false);
    }
  }

  async function confirm() {
    if (!store || !day || !windowId || busy) return;
    const receiptEmail = email.trim();
    if (receiptEmail && !EMAIL_FORMAT.test(receiptEmail)) {
      setError(ERROR_COPY.invalid_email);
      return;
    }
    setError("");
    setBusy(true);
    const ticket = app.startClaim();
    try {
      const res = await pickup.bookPickup({
        itemId: item!.id,
        storeId: store.id,
        day,
        windowId,
        size,
        ...(receiptEmail ? { receiptEmail } : {}),
        expectedPoints: item!.points,
        requestKey: keyForIntent(),
      });
      if (!app.claimIsCurrent(ticket)) return;
      intentKey.current = null;
      if (res.status && res.status !== "pending_pickup") {
        // A retry replayed a booking that has since ended (picked up, cancelled, expired or a
        // no-show): say which, apply the server's balance, and don't show it as a live pickup.
        if (res.balance !== null) app.setClaimBalance(ticket, res.balance);
        setError(replayedBookingMessage(res.status));
        return;
      }
      const d = visitDayLabels(day);
      setBooked({
        storeName: store.name,
        dayLong: d?.long ?? day,
        windowLabel: windowLabelOf(windowId),
      });
      setReceiptAsked(Boolean(receiptEmail));
      app.addOrder({
        code: res.confirmationCode,
        item: item!,
        size,
        storeName: store.name,
        dayLabel: d ? `${d.dow} ${d.label}` : day,
        windowLabel: windowLabelOf(windowId),
        status: "pending_pickup",
        // The server says whether it can still change (a replay can come back later); the demo
        // client says nothing, and a new booking can always change.
        cancellable: res.cancellable ?? true,
        expiresAt: res.expiresAt ?? null,
        storeId: store.id,
        storeAddress: store.address ?? null,
        day,
        windowId,
        reschedulable: res.reschedulable ?? true,
        visitMissed: false,
      });
      if (res.balance !== null) app.setClaimBalance(ticket, res.balance);
      else app.addPoints(-item!.points);
      app.refreshCatalog();
      setReceiptQueued(typeof res.receiptQueued === "boolean" ? res.receiptQueued : null);
      setCode(res.confirmationCode);
      setStep("done");
    } catch (err) {
      if (!app.claimIsCurrent(ticket)) return;
      setError(failure(err, "We couldn’t book that pickup. Your points weren’t used. Try again."));
    } finally {
      app.finishClaim(ticket);
      setBusy(false);
    }
  }

  // Notify me: a demo drop's start, or a sold-out live item coming back (slice N3).
  const restockKey =
    soldOut && typeof item.numericId === "number" ? `reward_item:${item.numericId}` : null;
  const notifyWords = () => {
    if (isLead && drop) {
      const when = dropWhenLong(Date.parse(drop.startsAt));
      return {
        key: drop.id,
        lead: `Join and we’ll save your interest in the drop. It goes live ${when}.`,
        done: `We saved your interest in the drop. It goes live ${when}.`,
      };
    }
    return {
      key: restockKey ?? "",
      lead: `Join and we’ll tell you when the ${item.shortName} is back in stock.`,
      done: `We’ll tell you when the ${item.shortName} is back in stock.`,
    };
  };
  const toggleNotify = () => {
    const words = notifyWords();
    // A returning member's session is still coming back (the buttons are disabled meanwhile).
    if (!words.key || app.restoringMember) return;
    if (!app.isMember) {
      sheet.open(<JoinFlow pending={{ type: "notify", ...words }} />, "Join Rewards");
      return;
    }
    setError("");
    app.requestNotify(words.key, !app.notified.has(words.key)).catch((err: unknown) => {
      setError(
        err instanceof RewardsApiError && err.code !== "unknown"
          ? ERROR_COPY[err.code]
          : "We couldn’t save that. Try again.",
      );
    });
  };

  if (step === "detail") {
    let footer;
    if (isLead && drop && !live) {
      const on = app.notified.has(drop.id);
      footer = (
        <>
          <button type="button" className="btn btn-primary btn-block" disabled>
            Drops {dropWhenShort(Date.parse(drop.startsAt))}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={toggleNotify}
            disabled={app.restoringMember}
            aria-busy={app.restoringMember || undefined}
            aria-pressed={on}
            data-testid="item-notify"
          >
            {on ? <IconCheck /> : <IconBell />} {on ? "Interest saved" : "Notify me"}
          </button>
        </>
      );
    } else if (isLead && owned) {
      footer = (
        <button type="button" className="btn btn-primary btn-block" disabled>
          You’ve got yours · 1 per member
        </button>
      );
    } else if (drawing === "called_off") {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="raffle-called-off"
          >
            Drawing called off
          </button>
          <p className="hint">This drawing was called off. Everyone’s points went back.</p>
        </>
      );
    } else if (drawing === "draw_passed") {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="raffle-ended"
          >
            Draw closed
          </button>
          <p className="hint">This draw has closed. If you won, you’ll see it here in Rewards.</p>
        </>
      );
    } else if (drawing === "rules_required") {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="raffle-closed"
          >
            Entries open soon
          </button>
          <p className="hint">
            Entries open once the official rules and free-entry method are published.
          </p>
        </>
      );
    } else if (noStores) {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="pickup-unavailable"
          >
            Pickup unavailable
          </button>
          <p className="hint">No stores are taking pickups right now. Check back soon.</p>
        </>
      );
    } else if (soldOut) {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="item-sold-out"
          >
            Out of stock
          </button>
          {restockKey ? (
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={toggleNotify}
              disabled={app.restoringMember}
              aria-busy={app.restoringMember || undefined}
              aria-pressed={app.isMember && app.notified.has(restockKey)}
              data-testid="item-notify-restock"
            >
              {app.isMember && app.notified.has(restockKey) ? <IconCheck /> : <IconBell />}{" "}
              {app.isMember && app.notified.has(restockKey)
                ? "We’ll tell you when it’s back"
                : "Notify me when it’s back"}
            </button>
          ) : null}
          <p className="hint">
            {restockKey && app.isMember && app.notified.has(restockKey)
              ? "Tap again to stop waiting."
              : "This one’s all gone for now. Check back after the next restock."}
          </p>
        </>
      );
    } else if (noWindows) {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="pickup-unavailable"
          >
            Pickup unavailable
          </button>
          <p className="hint">No pickup times are set right now. Check back soon.</p>
        </>
      );
    } else if (app.restoringMember) {
      // A returning member's session is coming back: wait for it, never offer Join meanwhile.
      footer = (
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled
          aria-busy="true"
          data-testid="item-restoring"
        >
          Checking your account…
        </button>
      );
    } else if (!app.isMember) {
      footer = (
        <>
          <button type="button" className="btn btn-primary btn-block" onClick={openJoin}>
            Join Rewards to {raffle ? "enter" : "redeem"}
          </button>
          <p className="hint">
            Browsing is open to everyone. {raffle ? "Entering" : "Redeeming"} needs an account.
          </p>
        </>
      );
    } else if (limitLeft !== null && (limitLeft <= 0 || (raffle && qty > limitLeft))) {
      // Slice M6: the app's own count says the limit is reached, so say it before the tap.
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="item-at-limit"
          >
            {limitLeft <= 0
              ? "You’ve got the most this item allows"
              : `Enter · ${formatPoints(cost)} pts`}
          </button>
          {limitLeft > 0 ? (
            <p className="hint">
              You can enter {limitLeft} more {limitLeft === 1 ? "time" : "times"}.
            </p>
          ) : null}
        </>
      );
    } else if (shortBy > 0) {
      footer = (
        <>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled
            data-testid="item-short"
          >
            {raffle ? "Enter" : "Redeem"} · {formatPoints(cost)} pts
          </button>
          <p className="hint">
            {app.points === 0 ? "You have 0 points so far. " : ""}You need {formatPoints(shortBy)}{" "}
            more points.{" "}
            <Link className="linkbtn" to="/scan">
              Scan a code
            </Link>
          </p>
        </>
      );
    } else if (item.hasSizes && !size) {
      footer = (
        <button type="button" className="btn btn-primary btn-block" disabled>
          Pick a size
        </button>
      );
    } else {
      footer = (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => void redeem()}
          disabled={busy}
        >
          {raffle
            ? `Enter${qty > 1 ? ` ${qty} times` : ""} · ${formatPoints(cost)} pts`
            : `Redeem · ${formatPoints(cost)} pts`}
        </button>
      );
    }
    const limitText = !raffle || isDraw ? memberLimitText(limit) : "";
    const drawWhen = item.drawAt ? weekdayMonthDay(Date.parse(item.drawAt)) : "";
    // Drops keep their own lines; shop items and prize drawings share theirs with the admin
    // preview (@ambros/current-cards).
    const kicker =
      isLead && drop
        ? `Drop ${drop.number} · ${drop.collab}`
        : isDraw
          ? "Drop · Draw"
          : shopItemKicker({ drawing: raffle, drawWhen, isNew: item.isNew });
    const text = isDraw
      ? `Only ${item.made ?? 12} were made, so it’s a draw, not a race. Each entry is ${formatPoints(item.points)} points. Winners are drawn ${drawWhen}${demoDate}, told here in Rewards, and pick up at a store with ID.`
      : __DEMO_CONTENT__ && isLead && drop && !raffle
        ? `Red camo, double canopy, made for Guam beaches. ${live ? `${drop.stockLeft} of ${drop.stockTotal} left.` : `Goes live ${dropWhenLong(Date.parse(drop.startsAt))}.`} ${pickupWhereLine(app.data.stores.length)} Bring a valid 21+ photo ID and your pickup code.`
        : shopItemText({
            drawing: raffle,
            description: item.description,
            drawWhen,
            demo: demoRaffle,
            storeCount: app.data.stores.length === 1 ? null : app.data.stores.length,
            // Merch limits sit directly below the price, ahead of any size choices.
            perMemberLimit: raffle ? limit : undefined,
            holdMissed: app.data.catalog.holdMissed,
          });
    const { pointsPerPack } = app.data.catalog;
    const packNote =
      raffle || (!app.isMember && pointsPerPack && item.points % pointsPerPack === 0)
        ? null
        : packBalanceText(item.points, pointsPerPack);
    const stores = app.data.stores;
    const pickupLine = pickupWhereLine(stores.length);
    const pickupAt = !raffle && stores.length ? text.lastIndexOf(pickupLine) : -1;
    return (
      <div key="detail" data-testid="item-detail" className="item-detail">
        <ItemSheetTop
          photo={itemCardPhoto(item)}
          soldOut={soldOut}
          kicker={kicker}
          name={item.name}
          points={formatPoints(item.points)}
          drawing={raffle}
          pointsPerPack={pointsPerPack}
        >
          {packNote ? <p className="fine">{packNote}</p> : null}
          {isLead && drop ? (
            <p className="p-limit">
              <span>{drop.perMemberLimit} per member</span>
              <span>{drop.stockTotal} on island</span>
              <span>
                {live ? `${drop.stockLeft} left` : dropWhenShort(Date.parse(drop.startsAt))}
              </span>
            </p>
          ) : limitText ? (
            <p className="p-limit">
              <span>{limitText}</span>
            </p>
          ) : null}
          {!raffle && !soldOut ? <LowStockLine left={item.stockLeft} /> : null}
          {demoRaffle ? <p className="demo-note">{item.raffleNotice ?? DEMO_RULES_LABEL}</p> : null}
          {raffle && (item.officialRulesUrl || item.freeEntry) ? (
            <div className="raffle-legal" data-testid="raffle-legal">
              {item.officialRulesUrl ? (
                <p>
                  <a href={item.officialRulesUrl} target="_blank" rel="noopener noreferrer">
                    Official rules
                  </a>
                </p>
              ) : null}
              {item.freeEntry ? (
                <p>
                  <b>No purchase necessary.</b> {item.freeEntry}
                </p>
              ) : null}
            </div>
          ) : null}
        </ItemSheetTop>
        {item.hasSizes && !soldOut ? (
          <>
            <p className="lbl">Size</p>
            <ChipRow label="Size" className="sizes" activeKey={size}>
              {sizes.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="size"
                  aria-pressed={size === s}
                  onClick={() => setSize(s)}
                >
                  {s}
                </button>
              ))}
            </ChipRow>
          </>
        ) : null}
        <div className="p-in item-copy">
          {pickupAt < 0 ? (
            <p className="p-text">{text}</p>
          ) : (
            <>
              {pickupAt > 0 ? <p className="p-text">{text.slice(0, pickupAt)}</p> : null}
              <details
                className="pickup-locations"
                onToggle={({ currentTarget }) => {
                  if (!currentTarget.open) return;
                  const body = currentTarget.closest<HTMLElement>(".pbody");
                  if (body) {
                    body.scrollTop +=
                      currentTarget.getBoundingClientRect().top - body.getBoundingClientRect().top;
                  }
                }}
              >
                <summary>
                  {stores.length === 1
                    ? "See the pickup store and hours"
                    : `See the ${stores.length} pickup stores and hours`}
                </summary>
                <dl>
                  {stores.map((s) => (
                    <div key={s.id}>
                      <dt>
                        <a
                          className="linkbtn"
                          href={guamMap(s.name, s.area)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {s.name}
                          {s.area ? ` · ${s.area}` : ""}
                        </a>
                      </dt>
                      <dd>
                        {hasTimes(s) ? (
                          <>
                            {storeDaysLabel(s)},{" "}
                            {(s.windows ?? pickup.windows()).map((w) => w.label).join(", ")}
                          </>
                        ) : (
                          "No times available"
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
              <p className="p-text">{text.slice(pickupAt + pickupLine.length)}</p>
            </>
          )}
        </div>
        {raffle && app.isMember ? (
          <>
            <p className="lbl">Entries</p>
            <div className="qty">
              <button
                type="button"
                aria-label="One fewer entry"
                disabled={busy}
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                −
              </button>
              <output className="num" aria-live="polite">
                {qty}
              </output>
              <button
                type="button"
                aria-label="One more entry"
                disabled={busy}
                onClick={() => setQty((q) => Math.min(10, q + 1))}
              >
                +
              </button>
            </div>
          </>
        ) : null}
        <div className="spacer" />
        <p className="msg pad" role="alert">
          {error}
        </p>
        <div className="pfoot">{footer}</div>
      </div>
    );
  }

  // Every step's root has its own key, so React never turns one step's button into the next one's
  // under the finger. The sheet then moves focus to the new step's [data-autofocus] heading.
  const back = (to: Step) => (
    <button
      type="button"
      className="btn btn-ghost"
      aria-label="Back"
      onClick={() => {
        // A notice belongs to the step it was shown on ("hours changed", "that day closed").
        setNotice("");
        setStep(to);
      }}
    >
      <IconBack />
    </button>
  );

  if (step === "store") {
    return (
      <div key="store" data-testid="pickup-store">
        <Steps n={1} />
        <Mini item={item} size={size} />
        {notice ? (
          <p className="msg pad" role="status" data-testid="pickup-notice">
            {notice}
          </p>
        ) : null}
        <p className="lbl" tabIndex={-1} data-autofocus>
          Where do you want to pick it up?
        </p>
        <div className="opts" role="group" aria-label="Pickup store">
          {app.data.stores.map((s) => (
            <button
              key={s.id}
              type="button"
              className="opt"
              disabled={!hasTimes(s)}
              aria-pressed={storeId === s.id}
              onClick={() => {
                setStoreId(s.id);
                setDay(null);
                setWindowId(null);
              }}
            >
              <span>
                <b>{s.name}</b>
                <span>
                  {s.area ? `${s.area} · ` : ""}
                  {hasTimes(s) ? `Pickup ${storeDaysLabel(s)}` : "No times available"}
                  {s.windows?.length ? ` · ${s.hours}` : ""}
                </span>
              </span>
              <i className="rad" />
            </button>
          ))}
        </div>
        <div className="pfoot two">
          {back("detail")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!store || !hasTimes(store)}
            onClick={() => {
              setNotice("");
              setStep("day");
            }}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "day" && store) {
    const dayOpen = Boolean(pickedDay(visits, day)?.windows.some((w) => w.open));
    return (
      <div key="day" data-testid="pickup-day">
        <Steps n={2} />
        <Mini item={item} size={size} />
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a day at {store.name}
        </p>
        {notice ? (
          <p className="msg pad" role="status" data-testid="pickup-day-notice">
            {notice}
          </p>
        ) : null}
        <VisitDayOptions
          visits={visits}
          selected={day}
          hours={store.hours}
          onPick={(iso) => {
            setDay(iso);
            setWindowId(null);
            setError("");
            setNotice("");
          }}
        />
        <div className="pfoot two">
          {back("store")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!dayOpen}
            onClick={() => setStep("window")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "window" && store) {
    const d = pickedDay(visits, day);
    return (
      <div key="window" data-testid="pickup-window">
        <Steps n={3} />
        <Mini item={item} size={size} />
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a time at {store.name}
          {d ? ` on ${d.dow} ${d.label}` : ""}
        </p>
        <VisitWindowOptions
          visits={visits}
          day={d}
          selected={windowId}
          onPick={(id) => {
            setWindowId(id);
            setError("");
          }}
        />
        {error ? (
          <p className="msg pad" role="alert" data-testid="pickup-window-error">
            {error}
          </p>
        ) : null}
        <div className="pfoot two">
          {back("day")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!windowStillOpen(d, windowId)}
            onClick={() => setStep("review")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "review" && store) {
    const d = day ? visitDayLabels(day) : null;
    return (
      <div key="review" data-testid="pickup-review">
        <Steps n={4} />
        <Mini item={item} size={size} />
        <p className="lbl" tabIndex={-1} data-autofocus>
          Check your pickup
        </p>
        <dl className="summary">
          <div>
            <dt>Store</dt>
            <dd>
              {store.name}
              {store.address ? (
                <>
                  <br />
                  <span className="fine">{store.address}</span>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Day</dt>
            <dd>{d?.long}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{windowLabelOf(windowId)}</dd>
          </div>
          <div>
            <dt>Points</dt>
            <dd>
              {formatPoints(item.points)} of {formatPoints(app.points)}
            </dd>
          </div>
          <div>
            <dt>Left after</dt>
            <dd>{formatPoints(app.points - item.points)} pts</dd>
          </div>
        </dl>
        <label className="lbl" htmlFor="receipt-email">
          Email me a receipt (optional)
        </label>
        <div className="pad">
          <input
            id="receipt-email"
            className="receipt-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              // Editing the address clears its own error, never an unrelated booking failure.
              if (error === ERROR_COPY.invalid_email) setError("");
            }}
            data-testid="receipt-email"
          />
        </div>
        <p className="fine pad">
          Bring a valid 21+ photo ID and your pickup code.{" "}
          {pickupHoldText(app.data.catalog.holdMissed)}
        </p>
        <p className="msg pad" role="alert">
          {error}
        </p>
        <div className="pfoot two">
          {back("window")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void confirm()}
          >
            Confirm pickup
          </button>
        </div>
      </div>
    );
  }

  if (step === "done" && booked) {
    return (
      <div key="done" data-testid="pickup-done">
        <div className="done">
          <div className="ok">
            <IconCheck />
          </div>
          <h2 tabIndex={-1} data-autofocus>
            Pickup booked
          </h2>
          <p>Show this code and your ID at {booked.storeName}.</p>
          <div className="code num" aria-label={`Confirmation code ${code}`}>
            {code}
          </div>
        </div>
        <dl className="summary">
          <div>
            <dt>Item</dt>
            <dd>
              {item.name}
              {size ? ` · ${size}` : ""}
            </dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>
              {booked.dayLong}
              <br />
              {booked.windowLabel}
            </dd>
          </div>
          <div>
            <dt>Balance</dt>
            <dd>{formatPoints(app.points)} pts</dd>
          </div>
        </dl>
        {liveBooking ? (
          receiptQueued ? (
            <p className="fine pad" data-testid="receipt-note">
              We’re emailing your receipt. 21+ · Enjoy responsibly · Do not forward to anyone under
              21.
            </p>
          ) : receiptAsked && receiptQueued === false ? (
            <p className="fine pad" data-testid="receipt-failed">
              Your pickup is booked, but we couldn’t send the receipt email. Keep the code above.
            </p>
          ) : null
        ) : __DEMO_CONTENT__ ? (
          <p className="fine pad">Demo booking: no text or email is sent from this preview.</p>
        ) : null}
        <div className="pfoot">
          <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  if (step !== "raffle-done") {
    // A step whose data went away (handled by the effect above): render nothing for this frame.
    return null;
  }

  return (
    <div key="raffle-done" data-testid="raffle-done">
      <div className="done">
        <div className="ok">
          <IconCheck />
        </div>
        <h2 tabIndex={-1} data-autofocus>
          You’re in the draw
        </h2>
        <p>
          {submittedQty} {submittedQty > 1 ? "entries" : "entry"} for the {item.name}
          {item.drawAt ? `, drawn ${weekdayMonthDay(Date.parse(item.drawAt))}` : ""}. Winners see it
          here in Rewards, and by email if you gave one when you joined.
        </p>
        <div className="code num">{code}</div>
      </div>
      {demoRaffle ? (
        <p className="demo-note pad" data-testid="raffle-done-demo">
          {item.raffleNotice ?? DEMO_RULES_LABEL}
        </p>
      ) : null}
      <div className="pfoot">
        <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
          Done
        </button>
      </div>
    </div>
  );
}
