import { useMatch } from "react-router-dom";
import type { CurrentEvent } from "../data/types";
import { EventMarker, EventSheet } from "../flows/EventSheet";
import { eventDayLabel, eventWhere } from "../lib/events";
import { clockLabel } from "../lib/time";
import { IconOut } from "./Icons";
import { useSheet } from "./Sheet";

export function EventRow({
  event,
  now,
  dated = false,
}: {
  event: CurrentEvent;
  now: number;
  dated?: boolean;
}) {
  const sheet = useSheet();
  const onEvents = useMatch("/events");
  const at = Date.parse(event.startsAt);
  const day = eventDayLabel(event, now);
  const showDay = !dated || day === "Now" || day === "Tonight";
  return (
    <li>
      <button
        type="button"
        className="ev"
        onClick={() =>
          sheet.open(
            <EventSheet event={event} />,
            event.title,
            onEvents ? { eventSlug: event.slug ?? event.id } : "/events/:slug",
          )
        }
        data-testid={`event-row-${event.id}`}
      >
        <span className="ev-when">
          {showDay ? <span>{day}</span> : null}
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
