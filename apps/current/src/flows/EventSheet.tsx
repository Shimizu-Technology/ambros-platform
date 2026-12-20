import { IconClock, IconOut, IconPin, IconTicket } from "../components/Icons";
import { Photo } from "../components/Media";
import type { CurrentEvent } from "../data/types";
import { eventWhere } from "../lib/events";
import { rewardsMode } from "../lib/rewardsMode";
import { dayLong, guamDay, weekdayShort } from "../lib/time";

/** One marker per row. 21+ always wins, so an alcohol event never hides its age marker. */
export function EventMarker({ event }: { event: CurrentEvent }) {
  if (event.adultOnly) return <span className="mk">21+</span>;
  if (event.isDrop) return <span className="mk mk-drop">Drop</span>;
  if (event.isFree) return <span className="mk mk-free">Free</span>;
  return null;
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
        <div className="p-date">
          <span className="k">{weekdayShort(at)}</span>
          <b className="num">{guamDay(at).day}</b>
        </div>
      )}
      <div className="p-in">
        <p className="k">{dayLong(at)}</p>
        <h2 className="p-title">{event.title}</h2>
        <ul className="facts">
          <li>
            <IconClock />
            <span>{event.timeLabel}</span>
          </li>
          <li>
            <IconPin />
            <span>{eventWhere(event)}</span>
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
            <span>No alcohol served. Everyone’s welcome.</span>
          </p>
        )}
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
        ) : (
          <p className="hint">Details may change. Check back before you head out.</p>
        )}
      </div>
    </div>
  );
}
