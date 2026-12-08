import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Calendar, HeartHandshake, MapPin, ShieldCheck } from "lucide-react";
import {
  DEFAULT_COMMUNITY_INITIATIVES,
  DEFAULT_PUBLIC_EVENTS,
  fetchPublicCommunityInitiatives,
  fetchPublicEvents,
  formatEventSchedule,
  type PublicCommunityInitiative,
  type PublicEventItem,
} from "../lib/communityEvents";

export type EventsFilter = "all" | "community" | "signature" | "21-plus";

const FILTER_CHIPS: ReadonlyArray<{ id: EventsFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "community", label: "Community" },
  { id: "signature", label: "Signature Events" },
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

  const [initiatives, setInitiatives] = useState<PublicCommunityInitiative[]>(
    initialInitiatives ?? (skipRemoteFetch ? DEFAULT_COMMUNITY_INITIATIVES : []),
  );
  const [events, setEvents] = useState<PublicEventItem[]>(
    initialEvents ?? (skipRemoteFetch ? DEFAULT_PUBLIC_EVENTS : []),
  );
  const [loading, setLoading] = useState(!skipRemoteFetch && !initialEvents && !initialInitiatives);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    let active = true;

    setLoading(true);
    setError(null);

    const load = async () => {
      const [ciRes, evRes] = await Promise.all([
        fetchPublicCommunityInitiatives(apiBaseUrl, controller.signal),
        fetchPublicEvents(apiBaseUrl, controller.signal),
      ]);

      if (!active) return;

      if (ciRes.error && evRes.error) {
        setError("We could not load community initiatives and events right now. Please try again.");
      } else {
        setInitiatives(ciRes.items);
        setEvents(evRes.items);
        setError(ciRes.error ?? evRes.error);
      }
      setLoading(false);
    };

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch]);

  const handleSelectFilter = (next: EventsFilter) => {
    if (next === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ filter: next }, { replace: true });
    }
  };

  const visibleInitiatives = useMemo(() => {
    if (activeFilter === "all" || activeFilter === "community") {
      return initiatives;
    }
    return [];
  }, [activeFilter, initiatives]);

  const visibleEvents = useMemo(() => {
    if (activeFilter === "community") return [];
    if (activeFilter === "signature") return events.filter((ev) => !ev.age_gate_21);
    if (activeFilter === "21-plus") return events.filter((ev) => ev.age_gate_21);
    return events;
  }, [activeFilter, events]);

  const isEmpty =
    !loading && !error && visibleInitiatives.length === 0 && visibleEvents.length === 0;

  return (
    <div>
      {/* Dark Flagship Header Band */}
      <section
        aria-labelledby="events-page-heading"
        className="py-12 sm:py-16 text-white"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <p
            className="ambros-display m-0 mb-3 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Community &amp; Signature Events
          </p>
          <h1
            id="events-page-heading"
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.8rem)] font-bold uppercase leading-[0.9] text-white"
          >
            Across Guam &amp; Oceania
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="mt-4 max-w-[58ch] text-[16.5px] leading-[1.55] text-[#d8d5cf]">
            Community impact programs, island tournaments, and signature gatherings. Events marked
            21+ require age verification before viewing details.
          </p>
        </div>
      </section>

      {/* Filter Bar — Single Horizontal Scroll Row (UI-01) */}
      <div className="border-b bg-white" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="ambros-wrap py-4">
          <div
            role="tablist"
            aria-label="Filter community and events"
            data-scroll-row
            className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
          >
            {FILTER_CHIPS.map((chip) => {
              const selected = activeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectFilter(chip.id)}
                  className={`ambros-display ambros-press shrink-0 whitespace-nowrap rounded-[2px] border px-4 py-2 text-[14px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    selected
                      ? "border-[#121212] bg-[#121212] text-white"
                      : "border-[#121212]/20 bg-[#f6f5f2] text-[#121212] hover:border-[#121212]"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Listing Content (UI-08 consistent spacing) */}
      <div className="ambros-wrap py-10 sm:py-14 space-y-12">
        {loading ? (
          <div role="status" aria-live="polite" className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6">
                <div className="h-4 w-24 bg-[#e4e2dd]" />
                <div className="mt-4 h-7 w-3/4 bg-[#e4e2dd]" />
                <div className="mt-3 h-16 w-full bg-white" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-6 text-[#121212]"
          >
            <p className="m-0 font-semibold">{error}</p>
          </div>
        ) : isEmpty ? (
          <div
            data-testid="events-empty-state"
            className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-10 text-center"
          >
            <p className="ambros-display m-0 text-[22px] font-bold uppercase text-[#121212]">
              No items in this category yet
            </p>
            <p className="mt-2 mb-0 text-[15.5px] text-[#5f5c57]">
              Try selecting another filter or check back soon for upcoming island events.
            </p>
            {activeFilter !== "all" ? (
              <button
                type="button"
                onClick={() => handleSelectFilter("all")}
                className="ambros-btn mt-5"
              >
                Show All
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Signature & 21+ Events Grid */}
            {visibleEvents.length > 0 ? (
              <section aria-labelledby="events-list-heading" className="space-y-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2
                    id="events-list-heading"
                    className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-[#121212]"
                  >
                    {activeFilter === "21-plus"
                      ? "21+ Events"
                      : activeFilter === "signature"
                        ? "Open Signature Events"
                        : "Signature Events"}
                  </h2>
                  <span className="text-[14px] text-[#5f5c57] tabular-nums">
                    {visibleEvents.length} {visibleEvents.length === 1 ? "event" : "events"}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {visibleEvents.map((event) => (
                    <article
                      key={event.slug}
                      data-testid={`event-card-${event.slug}`}
                      className="flex flex-col overflow-hidden rounded-[2px] border border-[#121212]/15 bg-white"
                    >
                      {/* Strictly ZERO imagery for 21+ events on open listing */}
                      {!event.age_gate_21 && event.media?.url ? (
                        <div className="aspect-[16/10] w-full overflow-hidden bg-[#121212]">
                          <img
                            src={event.media.url}
                            alt={event.media.alt_text}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        </div>
                      ) : null}

                      <div className="flex flex-1 flex-col gap-3 p-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="ambros-display inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[#5f5c57]">
                            <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {formatEventSchedule(event.starts_at, event.ends_at, event.timezone)}
                            </span>
                          </span>
                          {event.age_gate_21 ? (
                            <span
                              data-testid={`event-badge-21-${event.slug}`}
                              className="ambros-display inline-flex items-center gap-1 rounded-[2px] bg-[#121212] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-white"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>21+</span>
                            </span>
                          ) : (
                            <span className="ambros-display inline-flex items-center rounded-[2px] bg-[#f6f5f2] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#121212]">
                              All Ages
                            </span>
                          )}
                        </div>

                        <h3 className="ambros-display m-0 text-[clamp(1.45rem,2.4vw,1.9rem)] font-bold uppercase leading-[1.02] text-[#121212]">
                          {event.title}
                        </h3>

                        {event.venue ? (
                          <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-[#5f5c57]">
                            <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{event.venue}</span>
                          </p>
                        ) : null}

                        <p className="m-0 text-[15px] leading-[1.55] text-[#5f5c57]">
                          {event.summary}
                        </p>

                        <div className="mt-auto pt-3">
                          <Link
                            to={`/events/${event.slug}`}
                            className="ambros-btn ambros-btn--line w-full"
                          >
                            <span>
                              {event.age_gate_21
                                ? "Verify 21+ to View Details"
                                : "View Event Details"}
                            </span>
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Community Initiatives Grid */}
            {visibleInitiatives.length > 0 ? (
              <section aria-labelledby="community-list-heading" className="space-y-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2
                    id="community-list-heading"
                    className="ambros-display m-0 inline-flex items-center gap-2 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-[#121212]"
                  >
                    <HeartHandshake
                      className="h-6 w-6"
                      style={{ color: "var(--ambros-crimson)" }}
                      aria-hidden="true"
                    />
                    <span>Community Impact</span>
                  </h2>
                  <span className="text-[14px] text-[#5f5c57] tabular-nums">
                    {visibleInitiatives.length}{" "}
                    {visibleInitiatives.length === 1 ? "initiative" : "initiatives"}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                  {visibleInitiatives.map((initiative) => (
                    <article
                      key={initiative.slug}
                      data-testid={`events-community-card-${initiative.slug}`}
                      className="flex flex-col overflow-hidden rounded-[2px] border border-[#121212]/15 bg-[#f6f5f2]"
                    >
                      {initiative.media?.url ? (
                        <div className="aspect-[16/10] w-full overflow-hidden bg-[#121212]">
                          <img
                            src={initiative.media.url}
                            alt={initiative.media.alt_text}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        </div>
                      ) : null}

                      <div className="flex flex-1 flex-col gap-3 p-6">
                        {initiative.metric_highlight ? (
                          <p
                            className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.14em] tabular-nums"
                            style={{ color: "var(--ambros-crimson)" }}
                          >
                            {initiative.metric_highlight}
                          </p>
                        ) : null}
                        <h3 className="ambros-display m-0 text-[clamp(1.4rem,2.2vw,1.8rem)] font-bold uppercase leading-[1.02] text-[#121212]">
                          {initiative.title}
                        </h3>
                        <p className="m-0 text-[15px] leading-[1.55] text-[#5f5c57]">
                          {initiative.body}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
