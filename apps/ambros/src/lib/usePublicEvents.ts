import { useEffect, useState } from "react";
import { fetchPublicEvents, type PublicEventItem } from "./communityEvents";

// The Ambros feed already filters to published upcoming events.
export function isSignatureEvent(event: PublicEventItem) {
  return !event.age_gate_21;
}

export function usePublicEvents({
  apiBaseUrl,
  skipRemoteFetch,
  initialEvents,
}: {
  apiBaseUrl?: string;
  skipRemoteFetch: boolean;
  initialEvents?: PublicEventItem[];
}) {
  const [events, setEvents] = useState<PublicEventItem[]>(initialEvents ?? []);
  const [eventsLoading, setEventsLoading] = useState(!skipRemoteFetch && !initialEvents);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsAttempt, setEventsAttempt] = useState(0);

  useEffect(() => {
    if (skipRemoteFetch || initialEvents) return;
    const controller = new AbortController();
    let active = true;

    setEventsLoading(true);
    setEventsError(null);

    const load = async () => {
      const evRes = await fetchPublicEvents(apiBaseUrl, controller.signal);
      if (!active) return;

      if (evRes.error) {
        setEventsError(evRes.error);
      } else {
        setEvents(evRes.items);
      }
      setEventsLoading(false);
    };

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialEvents, eventsAttempt]);

  return {
    events,
    eventsLoading,
    eventsError,
    retryEvents: () => setEventsAttempt((prev) => prev + 1),
  };
}
