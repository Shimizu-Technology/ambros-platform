import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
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

export interface CommunityImpactSectionProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialInitiatives?: PublicCommunityInitiative[];
  initialEvents?: PublicEventItem[];
  compact?: boolean;
  showEventsPreview?: boolean;
}

export function CommunityImpactSection({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialInitiatives,
  initialEvents,
  compact = false,
  showEventsPreview = false,
}: CommunityImpactSectionProps) {
  const [initiatives, setInitiatives] = useState<PublicCommunityInitiative[]>(
    initialInitiatives ?? (skipRemoteFetch ? DEFAULT_COMMUNITY_INITIATIVES : []),
  );
  const [events, setEvents] = useState<PublicEventItem[]>(
    initialEvents ?? (skipRemoteFetch ? DEFAULT_PUBLIC_EVENTS : []),
  );
  const [loading, setLoading] = useState(!skipRemoteFetch && !initialInitiatives);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    let active = true;

    setLoading(true);
    setError(null);

    const load = async () => {
      const [ciResult, eventsResult] = await Promise.all([
        fetchPublicCommunityInitiatives(apiBaseUrl, controller.signal),
        showEventsPreview
          ? fetchPublicEvents(apiBaseUrl, controller.signal)
          : Promise.resolve({ items: [] as PublicEventItem[], error: null }),
      ]);

      if (!active) return;

      if (ciResult.error) {
        setError(ciResult.error);
      } else {
        setInitiatives(ciResult.items);
      }

      if (showEventsPreview && !eventsResult.error) {
        setEvents(eventsResult.items);
      }

      setLoading(false);
    };

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, showEventsPreview]);

  const displayedInitiatives = compact ? initiatives.slice(0, 3) : initiatives;
  const displayedEvents = showEventsPreview ? events.slice(0, 3) : [];

  return (
    <section
      id="community-impact"
      aria-labelledby="community-impact-heading"
      className={compact ? "border-t bg-[#f6f5f2] py-16 sm:py-24" : "bg-white py-12 sm:py-16"}
      style={compact ? { borderColor: "var(--ambros-hairline)" } : undefined}
    >
      <div className="ambros-wrap">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
          <div>
            <p
              className="ambros-display m-0 mb-3 inline-flex items-center gap-2 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              <HeartHandshake className="h-4 w-4" aria-hidden="true" />
              <span>Community Stewardship</span>
            </p>
            <h2
              id="community-impact-heading"
              className="ambros-display m-0 text-[clamp(2.2rem,5vw,4rem)] font-bold uppercase leading-[0.94] text-[#121212]"
            >
              Island Impact &amp; Signature Events
              <span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h2>
          </div>

          <div className="flex flex-wrap gap-3">
            {compact && (
              <Link to="/community" className="ambros-btn ambros-btn--line">
                Community Impact
              </Link>
            )}
            <Link to="/events" className="ambros-btn">
              <span>View All Events</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {loading ? (
          <div role="status" aria-live="polite" className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="rounded-[2px] border border-[#e4e2dd] bg-white p-6">
                <div className="h-4 w-28 bg-[#e4e2dd]" />
                <div className="mt-4 h-7 w-3/4 bg-[#e4e2dd]" />
                <div className="mt-3 h-16 w-full bg-[#f6f5f2]" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-[2px] border border-[#e22526]/30 bg-white p-6 text-[#121212]"
          >
            <p className="m-0 font-semibold">{error}</p>
          </div>
        ) : displayedInitiatives.length === 0 ? (
          <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center">
            <p className="m-0 text-[16px] text-[#5f5c57]">
              Community initiatives will be posted here soon.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {displayedInitiatives.map((initiative) => (
              <article
                key={initiative.slug}
                data-testid={`community-card-${initiative.slug}`}
                className="flex flex-col overflow-hidden rounded-[2px] border border-[#121212]/15 bg-white"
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

                  <h3 className="ambros-display m-0 text-[clamp(1.45rem,2.2vw,1.9rem)] font-bold uppercase leading-[1.02] text-[#121212]">
                    {initiative.title}
                  </h3>

                  <p className="m-0 text-[15px] leading-[1.55] text-[#5f5c57]">{initiative.body}</p>
                </div>
              </article>
            ))}
          </div>
        )}

        {showEventsPreview && displayedEvents.length > 0 ? (
          <div className="mt-12 border-t border-[#121212]/15 pt-10">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
              <h3 className="ambros-display m-0 text-[clamp(1.5rem,2.6vw,2.1rem)] font-bold uppercase leading-none text-[#121212]">
                Upcoming Signature Events
              </h3>
              <Link
                to="/events"
                className="ambros-display inline-flex items-center gap-1 text-[14px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline border-b border-[#e22526] pb-0.5"
              >
                <span>See full calendar</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {displayedEvents.map((event) => (
                <article
                  key={event.slug}
                  data-testid={`home-event-card-${event.slug}`}
                  className="flex flex-col gap-3 rounded-[2px] border border-[#121212]/15 bg-white p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[#5f5c57] ambros-display">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      {formatEventSchedule(event.starts_at, null, event.timezone)}
                    </span>
                    {event.age_gate_21 ? (
                      <span className="ambros-display inline-flex items-center gap-1 rounded-[2px] bg-[#121212] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-white">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        21+
                      </span>
                    ) : null}
                  </div>

                  <h4 className="ambros-display m-0 text-[1.45rem] font-bold uppercase leading-[1.02] text-[#121212]">
                    {event.title}
                  </h4>

                  {!event.age_gate_21 && event.venue ? (
                    <p className="m-0 inline-flex items-center gap-1.5 text-[13.5px] text-[#5f5c57]">
                      <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{event.venue}</span>
                    </p>
                  ) : null}

                  {!event.age_gate_21 && event.summary ? (
                    <p className="m-0 text-[14.5px] leading-[1.5] text-[#5f5c57]">
                      {event.summary}
                    </p>
                  ) : null}

                  <div className="mt-auto pt-2">
                    <Link
                      to={`/events/${event.slug}`}
                      className="ambros-display inline-flex items-center gap-1 text-[14px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline border-b border-[#e22526] pb-0.5"
                    >
                      <span>{event.age_gate_21 ? "Verify 21+ to view" : "Event details"}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
