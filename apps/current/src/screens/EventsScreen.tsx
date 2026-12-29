import { useEffect, useRef } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { EventSheet } from "../flows/EventSheet";
import { useFilterScroll } from "../components/useFilterScroll";
import { useViewportWidth } from "../components/useViewportWidth";
import { ChipRow } from "../components/ChipRow";
import { EventRow } from "../components/EventRow";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import {
  filterEvents,
  comingUp,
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
    case "all": {
      const later = events.some((event) => guamDaysBetween(now, Date.parse(event.startsAt)) > 6);
      return `${picksLine(count)} ${monthDay(now)} – ${monthDay(now + 6 * DAY_MS)}${later ? " and beyond" : ""}.`;
    }
    case "tonight":
      return `${picksLine(count)} Tonight on Guam.`;
    case "weekend":
      return events.some((e) => e.adultOnly)
        ? `${picksLine(count)} Bring your ID.`
        : picksLine(count);
    case "hafapass":
      return `${picksLine(count)} Tickets run through HåfaPass. Bring your ID.`;
    case "hafagolf":
      return `${picksLine(count)} Tee times and registration on HafaGolf.`;
    case "giveaways":
      // The feed marks giveaways, spins and drawings alike and says nothing about who can take
      // part or what's handed out, so the line makes no promise beyond the count.
      return picksLine(count);
  }
}

/** Calm empty copy, with the next filter worth trying (UX-02). */
const EMPTY_COPY: Record<EventFilter, { text: string; next: EventFilter | null }> = {
  all: {
    text: "Nothing listed yet.",
    next: null,
  },
  tonight: { text: "Quiet night. Try this weekend.", next: "weekend" },
  weekend: { text: "Nothing on the list for this weekend yet.", next: "all" },
  hafapass: { text: "No HåfaPass events on the list right now.", next: "all" },
  hafagolf: { text: "No HafaGolf rounds on the list right now.", next: "all" },
  giveaways: { text: "No giveaways on the list right now.", next: "all" },
};

export function EventsScreen() {
  const { page, holdScroll } = useFilterScroll();
  // Reveal the selected filter on entry, resize or rotation only, never on a tap.
  const width = useViewportWidth();
  const { data, reload } = useAppState();
  const now = useNow(60_000);
  const [params, setParams] = useSearchParams();
  const { slug } = useParams();
  const { open, hasLayer } = useSheet();
  const opened = useRef<string | undefined>(undefined);
  const event = slug && data.events.find((entry) => (entry.slug ?? entry.id) === slug);
  useEffect(() => {
    if (!slug) opened.current = undefined;
    if (!event || hasLayer || opened.current === slug || data.eventsStatus !== "ready") return;
    opened.current = slug;
    open(<EventSheet event={event} />, event.title, { parent: "/events" });
  }, [event, slug, data.eventsStatus, open, hasLayer]);
  const filter = parseFilter(params);
  const filters = FILTER_OPTIONS.filter(
    ({ id }) =>
      id === "all" ||
      id === "tonight" ||
      id === "weekend" ||
      filterEvents(data.events, id, now).length > 0,
  );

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
  const upcoming = !degraded && filter === "weekend" ? comingUp(data.events, now, list.length) : [];
  const empty = EMPTY_COPY[filter];

  return (
    <div ref={page} className="wrap evp">
      <div className="evp-side">
        <header className="evp-intro">
          <p className="k">Guam</p>
          <h1 className="dh" id="evH">
            Events
          </h1>
        </header>
        <ChipRow label="Filter events" className="chips" activeKey={width} testId="events-chips">
          {filters.map((o) => (
            <button
              key={o.id}
              type="button"
              className="chip"
              aria-pressed={filter === o.id}
              onClick={() => {
                holdScroll();
                choose(o.id);
              }}
            >
              {o.label}
            </button>
          ))}
        </ChipRow>
      </div>
      <div className="evp-main" aria-live="polite">
        {degraded || list.length ? (
          <p className="line">
            {degraded ? "This week’s list didn’t load." : lineFor(filter, list, now)}
          </p>
        ) : null}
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
          <EventRow key={e.id} event={e} now={now} dated />
        ))}
      </ul>
    </section>
  ));
}
