import type { CurrentEvent } from "../data/types";
import { EventMarker, EventSheet } from "../flows/EventSheet";
import { eventDayLabel, eventWhere } from "../lib/events";
import { clockLabel } from "../lib/time";
import { IconOut } from "./Icons";
import { useSheet } from "./Sheet";

export function EventRow({ event, now }: { event: CurrentEvent; now: number }) {
  const sheet = useSheet();
  const at = Date.parse(event.startsAt);
  return (
    <li>
      <button
        type="button"
        className="ev"
        onClick={() =>
          sheet.open(<EventSheet event={event} />, event.title, {
            eventSlug: event.slug ?? event.id,
          })
        }
        data-testid={`event-row-${event.id}`}
      >
        <span className="ev-when">
          <span>{eventDayLabel(event, now)}</span>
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
