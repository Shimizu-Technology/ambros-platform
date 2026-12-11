import { useRef, useState } from "react";
import { IconBack, IconCheck } from "../components/Icons";
import { useSheet } from "../components/Sheet";
import { randomCode, type MemberWin } from "../data/rewards";
import { ERROR_COPY, RewardsApiError } from "../lib/rewardsApi";
import { pickupDays, storeDaysLabel } from "../lib/pickup";
import { monthDay } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";

type Step = "store" | "day" | "window" | "review" | "done";

/** Refusals worth naming; anything else gets the generic retry line. */
const PRIZE_ERRORS = new Set([
  "invalid_pickup_store",
  "invalid_pickup_day",
  "invalid_pickup_window",
  "claim_closed",
  "prize_already_booked",
  "winner_changed",
  "raffle_closed",
  "not_found",
]);

/**
 * A drawing winner books the pickup for their prize (slice D1): store → day → time → confirm, the
 * same steps as merch, but free. The desk hands it over with the code and a 21+ photo ID.
 */
export function PrizeFlow({ win }: { win: MemberWin }) {
  const app = useAppState();
  const { now } = useDrop();
  const sheet = useSheet();
  const [step, setStep] = useState<Step>("store");
  const [storeId, setStoreId] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  // One key per confirmation: a retry after a lost answer returns the same booking.
  const intentKey = useRef<string | null>(null);
  const keyFor = () => (intentKey.current ??= `cgw${randomCode(21)}`);

  const store = app.data.stores.find((s) => s.id === storeId) ?? null;
  const windows = app.pickupClient.windows();
  const days = store ? pickupDays(store, now) : [];
  const chosenDay = days.find((d) => d.iso === day);
  const windowLabel = windows.find((w) => w.id === windowId)?.label ?? "";
  const claimBy = Date.parse(win.claimBy);

  const back = (to: Step) => (
    <button type="button" className="btn btn-ghost" aria-label="Back" onClick={() => setStep(to)}>
      <IconBack />
    </button>
  );

  async function confirm() {
    const book = app.pickupClient.bookPrize;
    if (!store || !day || !windowId || busy || !book) return;
    setBusy(true);
    setError("");
    try {
      const res = await book(win.id, { storeId: store.id, day, windowId, requestKey: keyFor() });
      intentKey.current = null;
      setCode(res.confirmationCode);
      app.retryOrders();
      setStep("done");
    } catch (err) {
      if (err instanceof RewardsApiError && err.status > 0) {
        intentKey.current = null;
        if (err.status === 401) {
          app.endSession();
          setError(ERROR_COPY.invalid_consumer_token);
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
    <div className="prize-head">
      <p className="lbl">You won</p>
      <h2 className="p-title">{win.itemTitle}</h2>
      {Number.isNaN(claimBy) ? null : (
        <p className="fine">
          Book your pickup by {monthDay(claimBy)}. It’s free: no points needed.
        </p>
      )}
    </div>
  );

  if (step === "store") {
    return (
      <div data-testid="prize-store">
        {head}
        <p className="lbl">Where do you want to pick it up?</p>
        {app.data.stores.length === 0 ? (
          <p className="hint">No stores are taking pickups right now. Check back soon.</p>
        ) : null}
        <div className="opts" role="group" aria-label="Pickup store">
          {app.data.stores.map((s) => (
            <button
              key={s.id}
              type="button"
              className="opt"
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
                  {s.area ? `${s.area} · ` : ""}Pickup {storeDaysLabel(s)}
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
            disabled={!store}
            onClick={() => setStep("day")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "day" && store) {
    return (
      <div data-testid="prize-day">
        {head}
        <p className="lbl">Pick a day at {store.name}</p>
        <div className="opts" role="group" aria-label="Pickup day">
          {days.map((d) => (
            <button
              key={d.iso}
              type="button"
              className="opt"
              aria-pressed={day === d.iso}
              onClick={() => {
                setDay(d.iso);
                setWindowId(null);
              }}
            >
              <span>
                <b>{d.long}</b>
                <span>{store.hours ?? "Pickup day"}</span>
              </span>
              <i className="rad" />
            </button>
          ))}
        </div>
        <div className="pfoot two">
          {back("store")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!day}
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
      <div data-testid="prize-window">
        {head}
        <p className="lbl">
          Pick a time{chosenDay ? ` on ${chosenDay.dow} ${chosenDay.label}` : ""}
        </p>
        <div className="opts" role="group" aria-label="Pickup time">
          {windows.map((w) => (
            <button
              key={w.id}
              type="button"
              className="opt"
              aria-pressed={windowId === w.id}
              onClick={() => setWindowId(w.id)}
            >
              <span>
                <b>{w.label}</b>
                <span>Show your pickup code at the store counter</span>
              </span>
              <i className="rad" />
            </button>
          ))}
        </div>
        <div className="pfoot two">
          {back("day")}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!windowId}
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
      <div data-testid="prize-review">
        {head}
        <p className="lbl">Check your pickup</p>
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
            disabled={busy}
            onClick={() => void confirm()}
          >
            Confirm pickup
          </button>
        </div>
      </div>
    );
  }

  if (step === "done" && store) {
    return (
      <div data-testid="prize-done">
        <div className="done">
          <div className="ok">
            <IconCheck />
          </div>
          <h2>Prize pickup booked</h2>
          <p>Show this code and a 21+ photo ID at {store.name}.</p>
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
              {chosenDay?.long}
              <br />
              {windowLabel}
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
