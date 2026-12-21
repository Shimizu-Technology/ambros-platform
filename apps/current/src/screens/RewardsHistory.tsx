import { useEffect, useRef, useState } from "react";
import type { ApiHistoryRow } from "../lib/rewardsApi";
import { RewardsApiError } from "../lib/rewardsApi";
import { formatPoints } from "../lib/points";
import { monthDay } from "../lib/time";
import { useAppState } from "../state/AppState";

/**
 * "History" on the Rewards tab (slice M5): every points change for this member, newest first, in
 * the server's plain words ("Picked up Dec 9 at Payless Dededo", "Adjusted by Current Guam: scan
 * failed"). Live members only; it reloads when the balance changes.
 */
export function RewardsHistory() {
  const app = useAppState();
  const listHistory = app.clients.pickup.listHistory;
  const member =
    app.session.status === "member" && app.session.kind === "live"
      ? app.session.account.public_reference
      : null;
  const [rows, setRows] = useState<ApiHistoryRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The first page is being read again (the balance changed): "Show older" waits, so an old
  // cursor can never be appended to the new first page.
  const [refreshing, setRefreshing] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const read = useRef(0);
  const [shownFor, setShownFor] = useState(member);

  // A different member (or none): nothing of the last member's stays. Reads still in flight for
  // them are ignored (each read and the cleanup below move `read`). The screen also keys this
  // list by member, so it remounts.
  if (shownFor !== member) {
    setShownFor(member);
    setRows([]);
    setNext(null);
    setStatus("loading");
  }

  useEffect(() => {
    if (!member || !listHistory || app.clients.pickup.source !== "live") return;
    const id = ++read.current;
    setStatus((s) => (s === "ready" ? s : "loading"));
    setRefreshing(true);
    listHistory().then(
      (page) => {
        if (id !== read.current) return;
        setRows(page.rows);
        setNext(page.next);
        setMoreError(false);
        setStatus("ready");
        setRefreshing(false);
      },
      (err) => {
        if (id !== read.current) return;
        if (err instanceof RewardsApiError && err.status === 401) app.endSession();
        setStatus("error");
        setRefreshing(false);
      },
    );
    return () => {
      read.current += 1;
    };
    // app.points: a new ledger row changes the balance, so the list re-reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member, listHistory, app.points, attempt]);

  if (!member || !listHistory || app.clients.pickup.source !== "live") return null;

  async function loadMore() {
    if (!next || more || refreshing || !listHistory) return;
    setMore(true);
    setMoreError(false);
    const id = read.current;
    try {
      const page = await listHistory(next);
      if (id !== read.current) return;
      setRows((prev) => [...prev, ...page.rows.filter((r) => !prev.some((p) => p.id === r.id))]);
      setNext(page.next);
    } catch (err) {
      if (id !== read.current) return;
      // Same handling as the first page: a session that ended signs out; anything else keeps
      // the rows and the cursor, and says so next to the button.
      if (err instanceof RewardsApiError && err.status === 401) app.endSession();
      else setMoreError(true);
    } finally {
      setMore(false);
    }
  }

  return (
    <section className="rs" aria-labelledby="h-hist" data-testid="rewards-history">
      <div className="sh-row">
        <h2 className="sh" id="h-hist">
          History
        </h2>
      </div>
      {status === "loading" && !rows.length ? (
        <p className="fine" role="status">
          Loading your history…
        </p>
      ) : null}
      {status === "error" ? (
        <p className="msg" role="alert">
          We couldn’t load your history.{" "}
          <button type="button" className="linkbtn" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      ) : null}
      {status === "ready" && !rows.length ? (
        <p className="fine">No points yet. Open Scan and tap “Scan with camera” to get started.</p>
      ) : null}
      {rows.length ? (
        <ul className="hist">
          {rows.map((row) => (
            <li key={row.id} data-testid={`history-${row.id}`}>
              <span className="hist-m">
                <b>{row.title}</b>
                <span>
                  {monthDay(Date.parse(row.created_at))}
                  {row.detail ? ` · ${row.detail}` : ""}
                </span>
                {row.visit?.address ? (
                  // Slice R4: the store visit's address, on the row that booked it.
                  <span data-testid={`history-visit-${row.id}`}>
                    {row.visit.store_name ? `${row.visit.store_name}, ` : ""}
                    {row.visit.address}
                  </span>
                ) : null}
              </span>
              <span className={`hist-p num${row.points > 0 ? " up" : ""}`}>
                {row.points > 0 ? "+" : "−"}
                {formatPoints(Math.abs(row.points))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {moreError ? (
        <p className="msg" role="alert" data-testid="history-more-error">
          We couldn’t load older history. Tap Show older to try again.
        </p>
      ) : null}
      {next ? (
        <button
          type="button"
          className="btn btn-ghost btn-block hist-more"
          onClick={() => void loadMore()}
          disabled={more || refreshing}
        >
          {more ? "Loading…" : "Show older"}
        </button>
      ) : null}
    </section>
  );
}
