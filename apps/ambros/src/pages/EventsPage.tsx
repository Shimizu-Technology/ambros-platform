import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Calendar, HeartHandshake, MapPin } from "lucide-react";
import {
  DEFAULT_COMMUNITY_INITIATIVES,
  fetchPublicCommunityInitiatives,
  formatEventSchedule,
  type PublicCommunityInitiative,
  type PublicEventItem,
} from "../lib/communityEvents";
import { ArchivalMediaFrame } from "../components/ArchivalMediaFrame";
import { ChipRow } from "../components/ChipRow";
import { usePublicEvents, isSignatureEvent } from "../lib/usePublicEvents";
import { usePageTitle } from "../lib/pageTitle";

export type EventsFilter = "all" | "community" | "signature" | "21-plus";

const FILTER_CHIPS: ReadonlyArray<{ id: EventsFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "community", label: "Community" },
  { id: "signature", label: "Signature events" },
  { id: "21-plus", label: "Adults 21 and over" },
];

function parseFilterParam(raw: string | null): EventsFilter {
  if (raw === "community" || raw === "signature" || raw === "21-plus") {
    return raw;
  }
  return "all";
}

export interface EventsPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialInitiatives?: PublicCommunityInitiative[];
  initialEvents?: PublicEventItem[];
}

export function EventsPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialInitiatives,
  initialEvents,
}: EventsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFilter = parseFilterParam(searchParams.get("filter"));
  usePageTitle("Events");
  const { events, eventsLoading, eventsError, retryEvents } = usePublicEvents({
    apiBaseUrl,
    skipRemoteFetch,
    initialEvents,
  });
  const noUpcoming = !eventsLoading && !eventsError && events.length === 0;
  const hasSignatureEvents = events.some(isSignatureEvent);
  // Old bookmarks should still show the other listings if the last signature event ended, and a
  // failed load hides the Signature chip, so All is the one shown pressed then. The address keeps
  // the filter, so a Retry that finds signature events goes back to it.
  const activeFilter =
    noUpcoming || (requestedFilter === "signature" && !eventsLoading && !hasSignatureEvents)
      ? "all"
      : requestedFilter;

  const [initiatives, setInitiatives] = useState<PublicCommunityInitiative[]>(
    initialInitiatives ?? (skipRemoteFetch ? DEFAULT_COMMUNITY_INITIATIVES : []),
  );
  const [initiativesLoading, setInitiativesLoading] = useState(
    !skipRemoteFetch && !initialInitiatives,
  );
  const [initiativesError, setInitiativesError] = useState<string | null>(null);
  const [initiativesAttempt, setInitiativesAttempt] = useState(0);

  useEffect(() => {
    if (skipRemoteFetch || initialInitiatives) return;
    const controller = new AbortController();
    let active = true;

    setInitiativesLoading(true);
    setInitiativesError(null);

    const load = async () => {
      const ciRes = await fetchPublicCommunityInitiatives(apiBaseUrl, controller.signal);
      if (!active) return;

      if (ciRes.error) {
        setInitiativesError(ciRes.error);
      } else {
        setInitiatives(ciRes.items);
      }
      setInitiativesLoading(false);
    };

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialInitiatives, initiativesAttempt]);

  const handleSelectFilter = (next: EventsFilter) => {
    if (next === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ filter: next }, { replace: true });
    }
  };

  const showEventsSection = activeFilter !== "community";
  const showInitiativesSection =
    (activeFilter === "all" && !noUpcoming) || activeFilter === "community";

  const visibleInitiatives = useMemo(() => {
    if (showInitiativesSection) {
      return initiatives;
    }
    return [];
  }, [showInitiativesSection, initiatives]);

  const visibleEvents = useMemo(() => {
    if (!showEventsSection) return [];
    if (activeFilter === "signature") return events.filter(isSignatureEvent);
    if (activeFilter === "21-plus") return events.filter((ev) => ev.age_gate_21);
    return events;
  }, [activeFilter, showEventsSection, events]);

  const anyVisibleLoading =
    (showEventsSection && eventsLoading) || (showInitiativesSection && initiativesLoading);
  const anyVisibleError =
    (showEventsSection && Boolean(eventsError)) ||
    (showInitiativesSection && Boolean(initiativesError));
  const isEmpty =
    !anyVisibleLoading &&
    !anyVisibleError &&
    visibleInitiatives.length === 0 &&
    visibleEvents.length === 0;

  return (
    <div>
      {/* Dark Flagship Header Band */}
      <section aria-labelledby="events-page-heading" className="page-band text-ink">
        <div className="ambros-wrap">
          <p
            className="ambros-display m-0 mb-3 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--red-ink)" }}
          >
            Community &amp; signature events
          </p>
          <h1
            id="events-page-heading"
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.8rem)] font-bold uppercase leading-[1.06] text-ink"
          >
            Events across our islands.
          </h1>
          <p className="mt-4 max-w-[58ch] text-[16.5px] leading-[1.55] text-ink-2">
            Find dates, places and details for our next events.
          </p>
        </div>
      </section>

      {/* Filter Bar — Single Horizontal Scroll Row (UI-01) */}
      {!eventsLoading && !noUpcoming && (
        <div className="border-b" style={{ borderColor: "var(--ambros-hairline)" }}>
          <div className="ambros-wrap py-4">
            <ChipRow label="Filter community and events" activeKey={activeFilter}>
              {FILTER_CHIPS.map((chip) => {
                if (chip.id === "signature" && !hasSignatureEvents) return null;
                const selected = activeFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectFilter(chip.id)}
                    className={`ambros-display ambros-press inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-[10px] border px-4 py-2 text-[14px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                      selected
                        ? "border-ink bg-ink text-white"
                        : "border-ink/20 bg-paper-2 text-ink hover:border-ink"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </ChipRow>
          </div>
        </div>
      )}

      {/* Main Listing Content (UI-08 consistent spacing, UX-02 independent error handling) */}
      <div className="ambros-wrap py-10 sm:py-14 space-y-12">
        {isEmpty ? (
          <div
            data-testid="events-empty-state"
            className="rounded-[10px] border border-line bg-paper-2 p-10 text-center"
          >
            <p className="ambros-display m-0 text-[22px] font-bold uppercase text-ink">
              {noUpcoming && showEventsSection
                ? "No upcoming events"
                : "No items in this category yet"}
            </p>
            <p className="mt-2 mb-0 text-[15.5px] text-ink-2">
              {noUpcoming && showEventsSection ? (
                <>
                  Check back for new dates or{" "}
                  <Link className="text-link" to="/community">
                    see our community projects
                  </Link>
                  .
                </>
              ) : (
                "Try another filter or check back soon."
              )}
            </p>
            {activeFilter !== "all" ? (
              <button
                type="button"
                onClick={() => handleSelectFilter("all")}
                className="ambros-btn mt-5"
              >
                Show all
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Signature & 21+ Events Section */}
            {showEventsSection ? (
              eventsLoading ? (
                <section aria-label="Loading events" aria-busy="true" className="space-y-6">
                  <div
                    role="status"
                    aria-live="polite"
                    className="grid grid-cols-1 gap-6 md:grid-cols-3"
                  >
                    {[0, 1, 2].map((item) => (
                      <div key={item} className="rounded-[10px] border border-line bg-paper-2 p-6">
                        <div className="h-4 w-24 bg-line" />
                        <div className="mt-4 h-7 w-3/4 bg-line" />
                        <div className="mt-3 h-16 w-full bg-mat" />
                      </div>
                    ))}
                  </div>
                </section>
              ) : eventsError ? (
                <section aria-labelledby="events-error-heading" className="space-y-4">
                  <h2
                    id="events-error-heading"
                    className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-ink"
                  >
                    Signature events
                  </h2>
                  <div
                    role="alert"
                    data-testid="events-fetch-error"
                    className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-red/30 bg-paper-2 p-6 text-ink"
                  >
                    <p className="m-0 font-semibold">{eventsError}</p>
                    <button
                      type="button"
                      onClick={retryEvents}
                      className="ambros-btn ambros-btn--line"
                    >
                      Retry
                    </button>
                  </div>
                </section>
              ) : visibleEvents.length > 0 ? (
                <section aria-labelledby="events-list-heading" className="space-y-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2
                      id="events-list-heading"
                      className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-ink"
                    >
                      {activeFilter === "21-plus"
                        ? "Events for adults 21 and over"
                        : activeFilter === "signature"
                          ? "Open signature events"
                          : "Signature events"}
                    </h2>
                    <span className="text-[14px] text-ink-2 tabular-nums">
                      {visibleEvents.length} {visibleEvents.length === 1 ? "event" : "events"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {visibleEvents.map((event) => (
                      // One card layout for every event: date, who may attend, title and details
                      // as text. Photos live on the event page. No age gate (spec v8 §4.0).
                      <article
                        key={event.slug}
                        data-testid={`event-card-${event.slug}`}
                        className="card flex flex-col"
                      >
                        <div className="flex flex-1 flex-col gap-3 p-6">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="ambros-display inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-2">
                              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {formatEventSchedule(
                                  event.starts_at,
                                  event.ends_at,
                                  event.timezone,
                                )}
                              </span>
                            </span>
                            <span
                              data-testid={`event-eligibility-${event.slug}`}
                              className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.1em] text-ink-2"
                            >
                              {event.age_gate_21 ? "Adults 21 and over" : "All ages"}
                            </span>
                          </div>

                          <h3 className="h3 [overflow-wrap:anywhere]">{event.title}</h3>

                          {event.venue ? (
                            <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>{event.venue}</span>
                            </p>
                          ) : null}

                          {event.summary ? (
                            <p className="m-0 text-[15px] leading-[1.55] text-ink-2">
                              {event.summary}
                            </p>
                          ) : null}

                          <div className="mt-auto pt-3">
                            <Link
                              to={`/events/${event.slug}`}
                              className="ambros-btn ambros-btn--line w-full"
                            >
                              <span>View event details</span>
                              <ArrowRight className="h-4 w-4" aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ) : null
            ) : null}

            {/* Community Initiatives Section */}
            {showInitiativesSection ? (
              initiativesLoading ? (
                <section
                  aria-label="Loading community initiatives"
                  aria-busy="true"
                  className="space-y-6"
                >
                  <div
                    role="status"
                    aria-live="polite"
                    className="grid grid-cols-1 gap-6 md:grid-cols-3"
                  >
                    {[0, 1, 2].map((item) => (
                      <div key={item} className="rounded-[10px] border border-line bg-paper-2 p-6">
                        <div className="h-4 w-24 bg-line" />
                        <div className="mt-4 h-7 w-3/4 bg-line" />
                        <div className="mt-3 h-16 w-full bg-mat" />
                      </div>
                    ))}
                  </div>
                </section>
              ) : initiativesError ? (
                <section aria-labelledby="community-error-heading" className="space-y-4">
                  <h2
                    id="community-error-heading"
                    className="ambros-display m-0 inline-flex items-center gap-2 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-ink"
                  >
                    <HeartHandshake
                      className="h-6 w-6"
                      style={{ color: "var(--red-ink)" }}
                      aria-hidden="true"
                    />
                    <span>Community impact</span>
                  </h2>
                  <div
                    role="alert"
                    data-testid="initiatives-fetch-error"
                    className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-red/30 bg-paper-2 p-6 text-ink"
                  >
                    <p className="m-0 font-semibold">{initiativesError}</p>
                    <button
                      type="button"
                      onClick={() => setInitiativesAttempt((prev) => prev + 1)}
                      className="ambros-btn ambros-btn--line"
                    >
                      Retry
                    </button>
                  </div>
                </section>
              ) : visibleInitiatives.length > 0 ? (
                <section aria-labelledby="community-list-heading" className="space-y-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2
                      id="community-list-heading"
                      className="ambros-display m-0 inline-flex items-center gap-2 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-ink"
                    >
                      <HeartHandshake
                        className="h-6 w-6"
                        style={{ color: "var(--red-ink)" }}
                        aria-hidden="true"
                      />
                      <span>Community impact</span>
                    </h2>
                    <span className="text-[14px] text-ink-2 tabular-nums">
                      {visibleInitiatives.length}{" "}
                      {visibleInitiatives.length === 1 ? "initiative" : "initiatives"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                    {visibleInitiatives.map((initiative) => (
                      <article
                        key={initiative.slug}
                        data-testid={`events-community-card-${initiative.slug}`}
                        className="card flex flex-col"
                      >
                        {/* The photo sits inside the card's padding so it keeps square corners
                            (photos 0–2px); without a photo the card is text only, never a
                            placeholder plate built from the first word of the metric. */}
                        {initiative.media?.url ? (
                          <div className="px-3 pt-3">
                            <ArchivalMediaFrame
                              url={initiative.media.url}
                              alt={initiative.media.alt_text}
                              objectKey={initiative.media.object_key}
                              aspectClassName="aspect-[16/10]"
                            />
                          </div>
                        ) : null}

                        <div className="flex flex-1 flex-col gap-3 p-6">
                          {initiative.metric_highlight ? (
                            <p
                              className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.14em] tabular-nums"
                              style={{ color: "var(--red-ink)" }}
                            >
                              {initiative.metric_highlight}
                            </p>
                          ) : null}
                          <h3 className="ambros-display m-0 text-[clamp(1.4rem,2.2vw,1.8rem)] font-bold uppercase leading-[1.02] text-ink">
                            {initiative.title}
                          </h3>
                          <p className="m-0 text-[15px] leading-[1.55] text-ink-2">
                            {initiative.body}
                          </p>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ) : null
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
