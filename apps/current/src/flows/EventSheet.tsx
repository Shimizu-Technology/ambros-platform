import { IconClock, IconOut, IconPin, IconTicket } from "../components/Icons";
import { Photo } from "../components/Media";
import type { CurrentEvent } from "../data/types";
import { eventWhere } from "../lib/events";
import { rewardsMode } from "../lib/rewardsMode";
import { guamMap } from "../lib/guamMap";
import { dayLong } from "../lib/time";

/** One marker per row. 21+ always wins, so an alcohol event never hides its age marker. */
export function EventMarker({ event }: { event: CurrentEvent }) {
  if (event.adultOnly) return <span className="mk">21+</span>;
  if (event.isDrop) return <span className="mk mk-drop">Drop</span>;
  if (event.isFree) return <span className="mk mk-free">Free</span>;
  return null;
}

// iCalendar uses UTC instants, escaped text and lines folded at 75 octets (RFC 5545).
function calendarUrl(event: CurrentEvent) {
  const stamp = (at: Date) =>
    at
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const text = (value: string) => value.replace(/([\\,;])/g, "\\$1").replace(/\r\n?|\n/g, "\\n");
  const encoder = new TextEncoder();
  function fold(line: string) {
    let result = "";
    let length = 0;
    for (const char of line) {
      const bytes = encoder.encode(char).length;
      if (length + bytes > 75) {
        result += "\r\n ";
        length = 1;
      }
      result += char;
      length += bytes;
    }
    return result;
  }
  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Current Guam//Events//EN",
    "BEGIN:VEVENT",
    "UID:current-guam-event-" + text(event.id),
    "DTSTAMP:" + stamp(new Date()),
    "DTSTART:" + stamp(new Date(event.startsAt)),
    ...(event.endsAt ? ["DTEND:" + stamp(new Date(event.endsAt))] : []),
    "SUMMARY:" + text(event.title),
    "LOCATION:" + text(eventWhere(event)),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
  return "data:text/calendar;charset=utf-8," + encodeURIComponent(calendar);
}

export function EventSheet({ event }: { event: CurrentEvent }) {
  const at = Date.parse(event.startsAt);
  const external = event.link.type !== "calendar" && event.link.url;
  return (
    <div data-testid="event-sheet">
      {event.photo ? (
        <div className="p-media">
          <Photo media={event.photo} />
        </div>
      ) : (
        <div className="p-date" style={{ background: "var(--teal)", color: "var(--ink)" }}>
          <span className="sh">{dayLong(at)}</span>
        </div>
      )}
      <div className="p-in">
        {event.photo ? <p className="k">{dayLong(at)}</p> : null}
        <h2 className="p-title">{event.title}</h2>
        <ul className="facts">
          <li>
            <IconClock />
            <span>{event.timeLabel}</span>
          </li>
          <li>
            <IconPin />
            {event.venue === "Guam" ? (
              <span>{eventWhere(event)}</span>
            ) : (
              <a
                className="linkbtn"
                href={guamMap(eventWhere(event))}
                target="_blank"
                rel="noopener noreferrer"
              >
                {eventWhere(event)}
              </a>
            )}
          </li>
          {event.priceLabel || event.link.type !== "calendar" ? (
            <li>
              <IconTicket />
              <span>
                {[
                  event.priceLabel,
                  event.link.type === "hafapass"
                    ? "tickets on HåfaPass"
                    : event.link.type === "hafagolf"
                      ? "registration on HafaGolf"
                      : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
                  .replace(/^./, (c) => c.toUpperCase())}
              </span>
            </li>
          ) : null}
        </ul>
        {event.adultOnly ? (
          <p className="note21">
            <span className="mk">21+</span>
            <span>
              21+ event. Bring a valid photo ID.
              {event.link.type === "hafapass"
                ? " HåfaPass checks age at checkout and at the door."
                : ""}
            </span>
          </p>
        ) : event.isDrop ? (
          <p className="note21">
            <span className="mk mk-drop">Drop</span>
            <span>
              Reserved items are handed over with a photo ID.
              {rewardsMode() !== "off" ? " Rewards members are 21+." : null}
            </span>
          </p>
        ) : (
          <p className="note21">
            <span className="mk mk-free">All ages</span>
            <span>Everyone’s welcome.</span>
          </p>
        )}
        {event.noAlcoholServed === true ? <p className="p-text">No alcohol served.</p> : null}
        <p className="p-text">{event.body}</p>
      </div>
      <div className="pfoot">
        {external ? (
          <a
            className="btn btn-primary btn-block"
            href={event.link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {event.link.label} <IconOut />
          </a>
        ) : event.source === "curated" && event.link.type === "calendar" ? (
          <a
            className="btn btn-primary btn-block"
            href={calendarUrl(event)}
            download="current-guam-event.ics"
          >
            {event.link.label}
          </a>
        ) : (
          <p className="hint">Details may change. Check back before you head out.</p>
        )}
      </div>
    </div>
  );
}
