import type { CurrentEvent } from "../data/types";
import { EventMarker, EventSheet } from "../flows/EventSheet";
import { eventWhere } from "../lib/events";
import { clockLabel, guamDaysBetween, weekdayShort } from "../lib/time";
import { IconOut } from "./Icons";
import { useSheet } from "./Sheet";

export function EventRow({ event, now }: { event: CurrentEvent; now: number }) {
  const sheet = useSheet();
  const at = Date.parse(event.startsAt);
  const tonight = guamDaysBetween(now, at) === 0;
  return (
    <li>
      <button
        type="button"
        className="ev"
        onClick={() => sheet.open(<EventSheet event={event} />, event.title)}
        data-testid={`event-row-${event.id}`}
      >
        <span className="ev-when">
          <span>{tonight ? "Tonight" : weekdayShort(at)}</span>
          <b>{clockLabel(at)}</b>
        </span>
        <span className="ev-m">
          <b>{event.title}</b>
          <span>
            {eventWhere(event)}
            {event.priceLabel ? ` · ${event.priceLabel}` : ""}
          </span>
          {event.link.type === "hafapass" ? (
            <span className="ev-hp">
              Tickets on HåfaPass <IconOut />
            </span>
          ) : event.link.type === "hafagolf" ? (
            <span className="ev-hp">
              Register on HafaGolf <IconOut />
            </span>
          ) : null}
        </span>
        <EventMarker event={event} />
      </button>
    </li>
  );
}
