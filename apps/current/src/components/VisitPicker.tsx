import type { VisitDay, VisitDaysState } from "../lib/visitDays";
import { bookableDays, windowReasonWords } from "../lib/visitDays";

/**
 * Slice R4: the day and time choices for a dated store visit, shared by the redeem flow, the prize
 * pickup and Change time. Only days with an open window show; a window that can't be picked stays
 * in the list, disabled, with why ("Full", "Starts too soon").
 */
export function VisitDayOptions({
  visits,
  selected,
  onPick,
  hours,
}: {
  visits: VisitDaysState;
  selected: string | null;
  onPick: (iso: string) => void;
  /** The store's hours, under each day. */
  hours?: string | null;
}) {
  if (visits.status === "loading" || visits.status === "idle") {
    return (
      <p className="hint" role="status" data-testid="visit-days-loading">
        Finding open times…
      </p>
    );
  }
  if (visits.status === "error") {
    return (
      <div className="hint" role="alert" data-testid="visit-days-error">
        <p>We couldn’t load the open times.</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={visits.reload}>
          Try again
        </button>
      </div>
    );
  }
  const days = bookableDays(visits.days);
  if (days.length === 0) {
    return (
      <p className="hint" role="status" data-testid="visit-days-none">
        No open pickup times at this store right now. Try another store.
      </p>
    );
  }
  return (
    <div className="opts" role="group" aria-label="Pickup day" data-testid="visit-days">
      {days.map((d) => (
        <button
          key={d.iso}
          type="button"
          className="opt"
          aria-pressed={selected === d.iso}
          onClick={() => onPick(d.iso)}
        >
          <span>
            <b>{d.long}</b>
            <span>{hours ?? "Pickup day"}</span>
          </span>
          <i className="rad" />
        </button>
      ))}
    </div>
  );
}

export function VisitWindowOptions({
  day,
  selected,
  onPick,
}: {
  day: VisitDay | null;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <div className="opts" role="group" aria-label="Pickup time" data-testid="visit-windows">
      {(day?.windows ?? []).map((w) => (
        <button
          key={w.id}
          type="button"
          className="opt"
          disabled={!w.open}
          aria-pressed={selected === w.id}
          onClick={() => onPick(w.id)}
        >
          <span>
            <b>{w.label}</b>
            <span>
              {w.open ? "Show your pickup code at the store counter" : windowReasonWords(w.reason)}
            </span>
          </span>
          <i className="rad" />
        </button>
      ))}
    </div>
  );
}
