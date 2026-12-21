import { useCallback, useState } from "react";
import { IconBack, IconCheck } from "../components/Icons";
import { useSheet } from "../components/Sheet";
import { useStepStartsAtTop } from "../components/sheetScroll";
import { VisitDayOptions, VisitWindowOptions } from "../components/VisitPicker";
import type { PickupStore } from "../data/types";
import { ERROR_COPY, errorCopy, RewardsApiError } from "../lib/rewardsApi";
import { pickedDay, useVisitDays, visitDayLabels, windowStillOpen } from "../lib/visitDays";
import { useAppState, type PickupOrder } from "../state/AppState";

type Step = "day" | "window" | "done";

/** Refusals that mean "pick another time": the times are read again. */
const RETRY_TIME = new Set(["visit_window_full", "visit_too_soon"]);

/**
 * Slice R4: move a booked store visit to another day or time at the same store, before the
 * booked time starts. The points stay used; only the visit moves.
 */
export function RescheduleFlow({ order }: { order: PickupOrder }) {
  const app = useAppState();
  const sheet = useSheet();
  const [step, setStep] = useState<Step>("day");
  useStepStartsAtTop(step);
  const [day, setDay] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [moved, setMoved] = useState<{ dayLong: string; windowLabel: string } | null>(null);
  const store = app.data.stores.find((s) => s.id === order.storeId) ?? null;
  const pickupClient = app.pickupClient;
  const load = useCallback(
    (s: PickupStore) => pickupClient.visitDays(s, Date.now()),
    [pickupClient],
  );
  const visits = useVisitDays(load, step === "done" ? null : store);

  if (!store) {
    return (
      <div className="p-in" data-testid="reschedule-no-store">
        <h2 className="p-title">Can’t change this time here</h2>
        <p className="p-text">
          {order.storeName} isn’t taking new pickup times right now. Ask the store, or cancel and
          redeem again.
        </p>
      </div>
    );
  }

  const d = pickedDay(visits, day);
  const labelOf = (id: string | null) => d?.windows.find((w) => w.id === id)?.label ?? "";
  const same = day === order.day && windowId === order.windowId;

  async function save() {
    if (!day || !windowId || busy || same) return;
    setBusy(true);
    setError("");
    try {
      const windowLabel = labelOf(windowId);
      await app.rescheduleOrder(order.code, { day, windowId, windowLabel });
      setMoved({ dayLong: visitDayLabels(day).long, windowLabel });
      setStep("done");
    } catch (err) {
      if (err instanceof RewardsApiError && err.status === 401) {
        app.endSession();
        setError(ERROR_COPY.invalid_consumer_token);
      } else if (err instanceof RewardsApiError && err.code === "invalid_pickup_day") {
        // The day itself is gone (closed, or past the booking range): back to the days.
        visits.reload();
        setDay(null);
        setWindowId(null);
        setError(errorCopy(err));
        setStep("day");
      } else if (err instanceof RewardsApiError && RETRY_TIME.has(err.code)) {
        visits.reload();
        setWindowId(null);
        setError(errorCopy(err));
      } else if (err instanceof RewardsApiError && err.code !== "unknown") {
        setError(errorCopy(err));
      } else {
        setError("We couldn’t change the time. Your pickup is still booked. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  const head = (
    <p className="fine pad" data-testid="reschedule-current">
      Now: {order.dayLabel}, {order.windowLabel} at {order.storeName}
    </p>
  );

  if (step === "day") {
    const dayOpen = Boolean(d?.windows.some((w) => w.open));
    return (
      <div key="day" data-testid="reschedule-day">
        {head}
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a new day at {store.name}
        </p>
        <VisitDayOptions
          visits={visits}
          selected={day}
          hours={store.hours}
          emptyText="No open pickup times at this store right now. Your pickup stays booked."
          onPick={(iso) => {
            setDay(iso);
            setWindowId(null);
            setError("");
          }}
        />
        {error ? (
          <p className="msg pad" role="alert" data-testid="reschedule-day-error">
            {error}
          </p>
        ) : null}
        <div className="pfoot">
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={!dayOpen}
            onClick={() => setStep("window")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (step === "window") {
    return (
      <div key="window" data-testid="reschedule-window">
        {head}
        <p className="lbl" tabIndex={-1} data-autofocus>
          Pick a new time{d ? ` on ${d.dow} ${d.label}` : ""}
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
        {same ? <p className="fine pad">That’s the time you already have.</p> : null}
        <p className="msg pad" role="alert" data-testid="reschedule-error">
          {error}
        </p>
        <div className="pfoot two">
          <button
            type="button"
            className="btn btn-ghost"
            aria-label="Back"
            onClick={() => setStep("day")}
          >
            <IconBack />
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || same || !windowStillOpen(d, windowId)}
            onClick={() => void save()}
            data-testid="reschedule-save"
          >
            Change time
          </button>
        </div>
      </div>
    );
  }

  return (
    <div key="done" data-testid="reschedule-done">
      <div className="done">
        <div className="ok">
          <IconCheck />
        </div>
        <h2 tabIndex={-1} data-autofocus>
          Time changed
        </h2>
        <p>
          {moved?.dayLong}, {moved?.windowLabel} at {store.name}. Same code: {order.code}.
        </p>
      </div>
      <div className="pfoot">
        <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
          Done
        </button>
      </div>
    </div>
  );
}
