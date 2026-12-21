import { useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { EventSheet } from "../flows/EventSheet";
import { ChipRow } from "../components/ChipRow";
import { EventRow } from "../components/EventRow";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import {
  filterEvents,
  FILTER_OPTIONS,
  groupByDay,
  parseFilter,
  type EventFilter,
} from "../lib/events";
import { dayLong, guamDaysBetween, monthDay, DAY_MS } from "../lib/time";
import { useAppState, useNow } from "../state/AppState";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

function picksLine(n: number): string {
  return `${WORDS[n] ?? n} ${n === 1 ? "pick" : "picks"}.`;
}

/** The headline's supporting line for a filter with results. */
function lineFor(filter: EventFilter, count: number, now: number): string {
  switch (filter) {
    case "all":
      return `Everything we’re into, ${monthDay(now)} – ${monthDay(now + 6 * DAY_MS)} and beyond.`;
    case "tonight":
      return "Weeknights count too.";
    case "weekend":
      return `${picksLine(count)} Bring your ID.`;
    case "hafapass":
      return `${picksLine(count)} Tickets and the 21+ check run through HåfaPass.`;
    case "hafagolf":
      return "Tee times and registration on HafaGolf.";
    case "giveaways":
      return `${picksLine(count)} Show up, enter, maybe win.`;
  }
}

/** Calm empty copy, with the next filter worth trying (UX-02). */
const EMPTY_COPY: Record<EventFilter, { text: string; next: EventFilter | null }> = {
  all: {
    text: "Nothing listed yet. New picks land every week, so check back Thursday.",
    next: null,
  },
  tonight: { text: "Quiet night. Try this weekend.", next: "weekend" },
  weekend: { text: "Nothing on the list for this weekend yet.", next: "all" },
  hafapass: { text: "No HåfaPass events on the list right now.", next: "all" },
  hafagolf: { text: "No HafaGolf rounds on the list right now.", next: "all" },
  giveaways: { text: "No giveaways on the list right now.", next: "all" },
};

export function EventsScreen() {
  const { data, reload } = useAppState();
  const now = useNow(60_000);
  const [params, setParams] = useSearchParams();
  const { slug } = useParams();
  const { open } = useSheet();
  const navigate = useNavigate();
  useEffect(() => {
    if (!slug || data.eventsStatus !== "ready") return;
    const event = data.events.find((entry) => (entry.slug ?? entry.id) === slug);
    if (event) open(<EventSheet event={event} />, event.title, "/events/:slug");
    // The sheet sits over the list. Closing it or changing filters should stay there.
    navigate({ pathname: "/events", search: params.toString() }, { replace: true });
  }, [slug, data.eventsStatus, data.events, open, navigate, params]);
  const filter = parseFilter(params);
  const option = FILTER_OPTIONS.find((o) => o.id === filter)!;

  // The filter lives in the URL (UX-05), so it survives reload and Back. Replacing keeps chip taps
  // out of the history stack: Back leaves the tab instead of stepping through filters.
  const choose = (next: EventFilter) =>
    setParams(next === "all" ? {} : { filter: next }, { replace: true });

  // Events don't wait on the rest of the app's data (data.status): only on the events feed, which
  // always settles (the client has a deadline).
  if (data.eventsStatus === "loading") return <ScreenState status="loading" onRetry={reload} />;

  const degraded = data.eventsStatus === "error";
  const list = degraded ? [] : filterEvents(data.events, filter, now);
  const groups = groupByDay(list);
  const empty = EMPTY_COPY[filter];

  return (
    <div className="wrap evp">
      <div className="evp-side">
        <p className="k">
          Guam · {monthDay(now)} – {monthDay(now + 6 * DAY_MS)}
        </p>
        <h1 className="dh" id="evH">
          {option.title}
        </h1>
        <p className="line">
          {degraded
            ? "This week’s list didn’t load."
            : list.length
              ? lineFor(filter, list.length, now)
              : "Nothing yet. Check back soon."}
        </p>
        <ChipRow label="Filter events" className="chips" activeKey={filter} testId="events-chips">
          {FILTER_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              className="chip"
              aria-pressed={filter === o.id}
              onClick={() => choose(o.id)}
            >
              {o.label}
            </button>
          ))}
        </ChipRow>
      </div>
      <div className="evp-main" aria-live="polite">
        {degraded ? (
          <div className="ev-state" role="status" data-testid="events-degraded">
            <p>Check your connection, then try again. The other tabs still work.</p>
            <button type="button" className="btn btn-ghost" onClick={reload}>
              Try again
            </button>
          </div>
        ) : groups.length ? (
          groups.map((g) => (
            <section className="daygrp" key={g.day}>
              <h2 className="k">
                {guamDaysBetween(now, g.day) === 0 ? "Today · " : ""}
                {dayLong(g.day + 12 * 3600 * 1000)}
              </h2>
              <ul className="evs">
                {g.events.map((e) => (
                  <EventRow key={e.id} event={e} now={now} />
                ))}
              </ul>
            </section>
          ))
        ) : (
          <div className="ev-state" data-testid="events-empty">
            <p>{empty.text}</p>
            {empty.next ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => choose(empty.next as EventFilter)}
              >
                See {FILTER_OPTIONS.find((o) => o.id === empty.next)!.label}
              </button>
            ) : null}
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
}
