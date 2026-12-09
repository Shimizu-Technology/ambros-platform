import { useSearchParams } from "react-router-dom";
import { ChipRow } from "../components/ChipRow";
import { EventRow } from "../components/EventRow";
import { ScreenState } from "../components/ScreenState";
import { Footer } from "../components/Shell";
import { filterEvents, groupByDay, parseWhen, WHEN_OPTIONS } from "../lib/events";
import { dayLong, guamDaysBetween, monthDay, DAY_MS } from "../lib/time";
import { useAppState, useNow } from "../state/AppState";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export function EventsScreen() {
  const { data, reload } = useAppState();
  const now = useNow(60_000);
  const [params, setParams] = useSearchParams();
  const when = parseWhen(params.get("when"));

  if (data.status !== "ready") return <ScreenState status={data.status} onRetry={reload} />;

  const list = filterEvents(data.events, when, now);
  const groups = groupByDay(list);
  const title = WHEN_OPTIONS.find((o) => o.id === when)!.label;
  const line =
    when === "tonight"
      ? list.length
        ? "Weeknights count too."
        : "Quiet night. Try this weekend."
      : when === "week"
        ? `Everything we’re into, ${monthDay(now)} – ${monthDay(now + 6 * DAY_MS)}.`
        : `${WORDS[list.length] ?? list.length} ${list.length === 1 ? "pick" : "picks"}. Bring your ID.`;

  return (
    <div className="wrap evp">
      <div className="evp-side">
        <p className="k">
          Guam · {monthDay(now)} – {monthDay(now + 6 * DAY_MS)}
        </p>
        <h1 className="dh" id="evH">
          {title}
        </h1>
        <p className="line">{line}</p>
        <ChipRow label="When" className="chips" activeKey={when} testId="events-chips">
          {WHEN_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              className="chip"
              aria-pressed={when === o.id}
              onClick={() => setParams({ when: o.id }, { replace: true })}
            >
              {o.label}
            </button>
          ))}
        </ChipRow>
      </div>
      <div className="evp-main">
        {groups.length ? (
          groups.map((g) => (
            <section className="daygrp" key={g.day}>
              <h2 className="k">
                {guamDaysBetween(now, g.day) === 0 ? "Tonight · " : ""}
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
          <p className="empty">Nothing listed for {title.toLowerCase()} yet. Try All week.</p>
        )}
      </div>
      <Footer />
    </div>
  );
}
