import { useCallback, useEffect, useRef, useState } from "react";
import { IconBack, IconCheck } from "../components/Icons";
import { useSheet } from "../components/Sheet";
import { useStepStartsAtTop } from "../components/sheetScroll";
import { randomCode, type MemberWin } from "../data/rewards";
import type { PickupStore } from "../data/types";
import { ERROR_COPY, errorCopy, RewardsApiError } from "../lib/rewardsApi";
import { storeDaysLabel } from "../lib/pickup";
import { pickedDay, useVisitDays, windowStillOpen } from "../lib/visitDays";
import { VisitDayOptions, VisitWindowOptions } from "../components/VisitPicker";
import { monthDay } from "../lib/time";
import { useAppState } from "../state/AppState";

type Step = "store" | "day" | "window" | "review" | "done";

/** Refusals worth naming; anything else gets the generic retry line. */
const PRIZE_ERRORS = new Set([
  "invalid_pickup_store",
  "invalid_pickup_day",
  "invalid_pickup_window",
  "visit_too_soon",
  "visit_window_full",
  "claim_closed",
  "prize_already_booked",
  "winner_changed",
  "raffle_closed",
  "not_found",
]);

/** What to say when a retried booking comes back already ended (the first try went through). */
function replayedPrizeMessage(status: string): string {
  switch (status) {
    case "fulfilled":
      return "This prize pickup was already booked, and it has since been picked up.";
    case "cancelled":
      return "This prize pickup was already booked, and it has since been cancelled. Check the You won card.";
    default:
      return "This prize pickup was already booked, and it has since ended. Check the You won card.";
  }
}

/**
 * A drawing winner books the pickup for their prize (slice D1): store → day → time → confirm, the
 * same steps as merch, but free. The desk hands it over with the code and a 21+ photo ID.
 *
 * The request key belongs to one choice of store, day and time: a retry of that same choice reuses
 * it (and gets the first booking back), a changed choice gets a new one. While it sends, the choice
 * can't change, and the confirmation shows what was sent, not the current lists.
 */
export function PrizeFlow({ win }: { win: MemberWin }) {
  const app = useAppState();
  const sheet = useSheet();
  const [step, setStep] = useState<Step>("store");
  useStepStartsAtTop(step);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [booked, setBooked] = useState<{
    storeName: string;
    dayLong: string;
    windowLabel: string;
  } | null>(null);
  // One key per confirmation intent: kept across a retry, replaced when the choice changes.
  const intentKey = useRef<string | null>(null);
  useEffect(() => {
    intentKey.current = null;
  }, [storeId, day, windowId]);
  const keyFor = () => (intentKey.current ??= `cgw${randomCode(21)}`);
  const store = app.data.stores.find((s) => s.id === storeId) ?? null;
  const windows = store?.windows ?? app.pickupClient.windows();
  const hasTimes = (s: PickupStore) => (s.windows ?? app.pickupClient.windows()).length > 0;
  // Slice R4: the store's open days and times, from the server.
  const pickupClient = app.pickupClient;
  const loadVisits = useCallback(
    (s: PickupStore) => pickupClient.visitDays(s, Date.now()),
    [pickupClient],
  );
  const visits = useVisitDays(
    loadVisits,
    step === "day" || step === "window" || step === "review" ? store : null,
  );
  const chosenDay = pickedDay(visits, day);
  const windowLabel =
    chosenDay?.windows.find((w) => w.id === windowId)?.label ??
    windows.find((w) => w.id === windowId)?.label ??
    "";
  const claimBy = Date.parse(win.claimBy);

  // The chosen store left the list (a refresh): start over from the store step, with a word why.
  const storeGone = (step === "day" || step === "window" || step === "review") && !store;
  useEffect(() => {
    if (!storeGone) return;
    setStoreId(null);
    setDay(null);
    setWindowId(null);
    setNotice("That store isn’t taking pickups any more. Pick another store.");
    setStep("store");
  }, [storeGone]);

  const back = (to: Step) => (
    <button
      type="button"
      className="btn btn-ghost"
      aria-label="Back"
      disabled={busy}
      onClick={() => {
        // A notice belongs to the step it was shown on ("hours changed", "that day closed").
        setNotice("");
        setStep(to);
      }}
    >
      <IconBack />
    </button>
  );

  async function confirm() {
    const book = app.pickupClient.bookPrize;
    if (!store || !day || !windowId || !windowLabel || busy || !book) return;
    // What is being sent, for the confirmation (never the lists as they are later).
    const sent = { storeName: store.name, dayLong: chosenDay?.long ?? day, windowLabel };
    setBusy(true);
    setError("");
    try {
      const res = await book(win.id, { storeId: store.id, day, windowId, requestKey: keyFor() });
      intentKey.current = null;
      app.retryOrders();
      if (res.status && res.status !== "pending_pickup") {
        setError(replayedPrizeMessage(res.status));
        return;
      }
      setBooked(sent);
      setCode(res.confirmationCode);
      setStep("done");
    } catch (err) {
      if (err instanceof RewardsApiError && err.status > 0) {
        intentKey.current = null;
        if (err.status === 401) {
          app.endSession();
          setError(ERROR_COPY.invalid_consumer_token);
        } else if (err.code === "invalid_pickup_day") {
          // The day itself is gone (closed, or out of the booking range): pick a day again.
          visits.reload();
          setDay(null);
          setWindowId(null);
          setNotice(errorCopy(err));
          setStep("day");
        } else if (err.code === "visit_window_full" || err.code === "visit_too_soon") {
          visits.reload();
          setWindowId(null);
          setStep("window");
          setError(errorCopy(err));
        } else if (err.code === "invalid_pickup_window") {
          app.refreshCatalog();
          setWindowId(null);
          setDay(null);
          setNotice("Pickup hours changed. Choose a store and time again.");
          setStep("store");
        } else {
          setError(
            PRIZE_ERRORS.has(err.code)
              ? ERROR_COPY[err.code]
              : "We couldn’t book that pickup. Try again.",
          );
          if (err.code === "prize_already_booked" || err.code === "winner_changed")
            app.retryOrders();
        }
      } else {
        setError(
          "We couldn’t confirm that went through. Check Your pickups, or try again: it won’t book twice.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const head = (
    <div className="prize-head" data-testid="prize-result">
      <p className="lbl">You won</p>
      <h2 className="p-title">{win.itemTitle}</h2>
      {Number.isNaN(claimBy) ? null : (
        <p className="fine">
          Book your pickup by {monthDay(claimBy)}. It’s free: no points needed.
        </p>
      )}
    </div>
  );

  const noTimes = (
    <p className="hint" data-testid="prize-no-windows">
      No pickup times are set right now. Check back soon.
    </p>
  );

  if (step === "store") {
    return (
      <div key="store" data-testid="prize-store">
        {head}
        {notice ? (
          <p className="msg pad" role="status" data-testid="prize-notice">
            {notice}
          </p>
        ) : null}
        {/* Not on opening, when "You won" comes first. */}
        <p className="lbl" tabIndex={-1} data-autofocus={storeId ? true : undefined}>
          Where do you want to pick it up?
        </p>
        {app.data.stores.length === 0 ? (
          <p className="hint">No stores are taking pickups right now. Check back soon.</p>
        ) : !app.data.stores.some(hasTimes) ? (
          noTimes
        ) : null}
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
        <div className="pfoot">
          <button
            type="button"
            className="btn btn-primary btn-block"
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
    return (
      <div key="day" data-testid="prize-day">
        {head}
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a day at {store.name}
        </p>
        {notice ? (
          <p className="msg pad" role="status" data-testid="prize-day-notice">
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
            disabled={!chosenDay?.windows.some((w) => w.open)}
            onClick={() => setStep("window")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "window" && store) {
    return (
      <div key="window" data-testid="prize-window">
        {head}
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a time{chosenDay ? ` on ${chosenDay.dow} ${chosenDay.label}` : ""}
        </p>
        {windows.length === 0 ? noTimes : null}
        <VisitWindowOptions
          visits={visits}
          day={chosenDay}
          selected={windowId}
          onPick={(id) => {
            setWindowId(id);
            setError("");
          }}
        />
        {error ? (
          <p className="msg pad" role="alert">
            {error}
          </p>
        ) : null}
        <div className="pfoot two">
          {back("day")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!windowStillOpen(chosenDay, windowId)}
            onClick={() => setStep("review")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "review" && store) {
    return (
      <div key="review" data-testid="prize-review">
        {head}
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
            <dd>{chosenDay?.long}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{windowLabel}</dd>
          </div>
          <div>
            <dt>Points</dt>
            <dd>Free</dd>
          </div>
        </dl>
        <p className="fine pad">Bring a valid 21+ photo ID and your pickup code.</p>
        <p className="msg pad" role="alert">
          {error}
        </p>
        <div className="pfoot two">
          {back("window")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !windowLabel}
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
      <div key="done" data-testid="prize-done">
        <div className="done">
          <div className="ok">
            <IconCheck />
          </div>
          <h2 tabIndex={-1} data-autofocus>
            Prize pickup booked
          </h2>
          <p>Show this code and a 21+ photo ID at {booked.storeName}.</p>
          <div className="code num" aria-label={`Pickup code ${code}`}>
            {code}
          </div>
        </div>
        <dl className="summary">
          <div>
            <dt>Prize</dt>
            <dd>{win.itemTitle}</dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>
              {booked.dayLong}
              <br />
              {booked.windowLabel}
            </dd>
          </div>
        </dl>
        <div className="pfoot">
          <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return null;
}
