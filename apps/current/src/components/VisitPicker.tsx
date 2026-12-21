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
  emptyText = "No open pickup times at this store right now. Try another store.",
}: {
  visits: VisitDaysState;
  selected: string | null;
  onPick: (iso: string) => void;
  /** The store's hours, under each day. */
  hours?: string | null;
  /** What to say when no day has an open time (Change time can't offer another store). */
  emptyText?: string;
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
        {emptyText}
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

/**
 * The picked day's windows. While the days are read again (after a refusal) it says so; if that
 * read fails it offers Try again; and a day with no open window left says to go back.
 */
export function VisitWindowOptions({
  visits,
  day,
  selected,
  onPick,
}: {
  visits: VisitDaysState;
  day: VisitDay | null;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  if (visits.status === "loading" || visits.status === "idle") {
    return (
      <p className="hint" role="status" data-testid="visit-windows-loading">
        Finding open times…
      </p>
    );
  }
  if (visits.status === "error") {
    return (
      <div className="hint" role="alert" data-testid="visit-windows-error">
        <p>We couldn’t load the open times.</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={visits.reload}>
          Try again
        </button>
      </div>
    );
  }
  if (!day || !day.windows.some((w) => w.open)) {
    return (
      <p className="hint" role="status" data-testid="visit-windows-none">
        No open times left that day. Go back and pick another day.
      </p>
    );
  }
  return (
    <div className="opts" role="group" aria-label="Pickup time" data-testid="visit-windows">
      {day.windows.map((w) => (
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
