import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Calendar, HeartHandshake, MapPin, ShieldCheck } from "lucide-react";
import {
  DEFAULT_COMMUNITY_INITIATIVES,
  fetchPublicCommunityInitiatives,
  fetchPublicEvents,
  formatEventSchedule,
  type PublicCommunityInitiative,
  type PublicEventItem,
} from "../lib/communityEvents";
import { ArchivalMediaFrame } from "../components/ArchivalMediaFrame";
import { ChipRow } from "../components/ChipRow";
import { usePageTitle } from "../lib/pageTitle";

export type EventsFilter = "all" | "community" | "signature" | "21-plus";

const FILTER_CHIPS: ReadonlyArray<{ id: EventsFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "community", label: "Community" },
  { id: "signature", label: "Signature events" },
  { id: "21-plus", label: "21+ Events" },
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
  const activeFilter = parseFilterParam(searchParams.get("filter"));
  usePageTitle("Events");

  const [initiatives, setInitiatives] = useState<PublicCommunityInitiative[]>(
    initialInitiatives ?? (skipRemoteFetch ? DEFAULT_COMMUNITY_INITIATIVES : []),
  );
  const [events, setEvents] = useState<PublicEventItem[]>(initialEvents ?? []);
  const [initiativesLoading, setInitiativesLoading] = useState(
    !skipRemoteFetch && !initialInitiatives,
  );
  const [eventsLoading, setEventsLoading] = useState(!skipRemoteFetch && !initialEvents);
  const [initiativesError, setInitiativesError] = useState<string | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [initiativesAttempt, setInitiativesAttempt] = useState(0);
  const [eventsAttempt, setEventsAttempt] = useState(0);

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

  const handleSelectFilter = (next: EventsFilter) => {
    if (next === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ filter: next }, { replace: true });
    }
  };

  const showEventsSection = activeFilter !== "community";
  const showInitiativesSection = activeFilter === "all" || activeFilter === "community";

  const visibleInitiatives = useMemo(() => {
    if (showInitiativesSection) {
      return initiatives;
    }
    return [];
  }, [showInitiativesSection, initiatives]);

  const visibleEvents = useMemo(() => {
    if (!showEventsSection) return [];
    if (activeFilter === "signature") return events.filter((ev) => !ev.age_gate_21);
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
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.8rem)] font-bold uppercase leading-[0.9] text-ink"
          >
            Events across our islands.
          </h1>
          <p className="mt-4 max-w-[58ch] text-[16.5px] leading-[1.55] text-ink-2">
            Community impact programs, island tournaments, and signature gatherings. Events marked
            21+ require age verification before viewing details.
          </p>
        </div>
      </section>

      {/* Filter Bar — Single Horizontal Scroll Row (UI-01) */}
      <div className="border-b" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="ambros-wrap py-4">
          <ChipRow label="Filter community and events" activeKey={activeFilter}>
            {FILTER_CHIPS.map((chip) => {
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

      {/* Main Listing Content (UI-08 consistent spacing, UX-02 independent error handling) */}
      <div className="ambros-wrap py-10 sm:py-14 space-y-12">
        {isEmpty ? (
          <div
            data-testid="events-empty-state"
            className="rounded-[10px] border border-line bg-paper-2 p-10 text-center"
          >
            <p className="ambros-display m-0 text-[22px] font-bold uppercase text-ink">
              No items in this category yet
            </p>
            <p className="mt-2 mb-0 text-[15.5px] text-ink-2">
              Try selecting another filter or check back soon for upcoming island events.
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
                      onClick={() => setEventsAttempt((prev) => prev + 1)}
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
                        ? "21+ Events"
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
                      // One card layout for every event: date, tag, title and details as text.
                      // Photos live on the event page, and 21+ cards never carry any imagery.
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
                            {event.age_gate_21 ? (
                              <span
                                data-testid={`event-badge-21-${event.slug}`}
                                className="ambros-display inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-white"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>21+</span>
                              </span>
                            ) : (
                              <span className="ambros-display inline-flex items-center rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-ink">
                                All ages
                              </span>
                            )}
                          </div>

                          <h3 className="h3">{event.title}</h3>

                          {/* For 21+ events on open pages, render ONLY title, date/time, and 21+ badge */}
                          {!event.age_gate_21 && event.venue ? (
                            <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>{event.venue}</span>
                            </p>
                          ) : null}

                          {!event.age_gate_21 && event.summary ? (
                            <p className="m-0 text-[15px] leading-[1.55] text-ink-2">
                              {event.summary}
                            </p>
                          ) : null}

                          <div className="mt-auto pt-3">
                            <Link
                              to={`/events/${event.slug}`}
                              className="ambros-btn ambros-btn--line w-full"
                            >
                              <span>
                                {event.age_gate_21
                                  ? "Verify 21+ to view details"
                                  : "View event details"}
                              </span>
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
