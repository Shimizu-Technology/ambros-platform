import { useEffect } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { EventSheet } from "../flows/EventSheet";
import { ChipRow } from "../components/ChipRow";
import { EventRow } from "../components/EventRow";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import {
  filterEvents,
  filterWindow,
  FILTER_OPTIONS,
  groupByDay,
  parseFilter,
  type EventFilter,
} from "../lib/events";
import type { CurrentEvent } from "../data/types";
import { dayLong, guamDaysBetween, monthDay, DAY_MS } from "../lib/time";
import { useAppState, useNow } from "../state/AppState";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

function picksLine(n: number): string {
  return `${WORDS[n] ?? n} ${n === 1 ? "pick" : "picks"}.`;
}

/** The headline's supporting line for a filter with results. */
function lineFor(filter: EventFilter, events: CurrentEvent[], now: number): string {
  const count = events.length;
  switch (filter) {
    case "all":
      return `Everything we’re into, ${monthDay(now)} – ${monthDay(now + 6 * DAY_MS)} and beyond.`;
    case "tonight":
      return "Weeknights count too.";
    case "weekend":
      return events.some((e) => e.adultOnly)
        ? `${picksLine(count)} Bring your ID.`
        : picksLine(count);
    case "hafapass":
      return `${picksLine(count)} Tickets and the 21+ check run through HåfaPass.`;
    case "hafagolf":
      return "Tee times and registration on HafaGolf.";
    case "giveaways":
      return `${picksLine(count)} Free merch while it lasts. Members only.`;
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
  const event = slug && data.events.find((entry) => (entry.slug ?? entry.id) === slug);
  useEffect(() => {
    if (!event || data.eventsStatus !== "ready") return;
    open(<EventSheet event={event} />, event.title, "/events/:slug");
    // The sheet sits over the list. Closing it or changing filters should stay there.
    navigate({ pathname: "/events", search: params.toString() }, { replace: true });
  }, [event, data.eventsStatus, open, navigate, params]);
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
  if (slug && !degraded && !event)
    return (
      <div className="wrap evp">
        <div className="ev-state">
          <h1 className="sh">This event isn’t available</h1>
          <p>This event isn’t on the list any more.</p>
          <Link className="btn btn-ghost" to="/events" replace>
            All events
          </Link>
        </div>
        <Footer />
      </div>
    );

  const list = degraded ? [] : filterEvents(data.events, filter, now);
  const weekendEnd = filter === "weekend" && filterWindow(filter, now)?.[1];
  const upcoming =
    !degraded && weekendEnd && list.length < 3
      ? filterEvents(data.events, "all", weekendEnd).slice(0, 3 - list.length)
      : [];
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
        {degraded || list.length ? (
          <p className="line">
            {degraded ? "This week’s list didn’t load." : lineFor(filter, list, now)}
          </p>
        ) : null}
        <ChipRow label="Filter events" className="chips" activeKey={filter} testId="events-chips">
          {FILTER_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              className="chip"
              aria-pressed={filter === o.id}
              onClick={() => choose(o.id)}
            >
              {o.id === "all" && filter !== "all" ? "All events" : o.label}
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
        ) : list.length ? (
          <EventDays events={list} now={now} />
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
        {upcoming.length ? (
          <section className="wk">
            <h2 className="sh">Coming up</h2>
            <EventDays events={upcoming} now={now} heading="h3" />
          </section>
        ) : null}
      </div>
      <Footer />
    </div>
  );
}

function EventDays({
  events,
  now,
  heading: Heading = "h2",
}: {
  events: CurrentEvent[];
  now: number;
  heading?: "h2" | "h3";
}) {
  return groupByDay(events).map((g) => (
    <section className="daygrp" key={g.day}>
      <Heading className="k">
        {guamDaysBetween(now, g.day) === 0 ? "Today · " : ""}
        {dayLong(g.day + 12 * 3600 * 1000)}
      </Heading>
      <ul className="evs">
        {g.events.map((e) => (
          <EventRow key={e.id} event={e} now={now} />
        ))}
      </ul>
    </section>
  ));
}
