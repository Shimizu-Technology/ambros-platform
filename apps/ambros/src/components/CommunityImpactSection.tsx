import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, MapPin } from "lucide-react";
import {
  DEFAULT_COMMUNITY_INITIATIVES,
  fetchPublicCommunityInitiatives,
  fetchPublicEvents,
  type PublicCommunityInitiative,
  type PublicEventItem,
} from "../lib/communityEvents";
import { ArchivalMediaFrame, ImpactPlate } from "./ArchivalMediaFrame";

export interface CommunityImpactSectionProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialInitiatives?: PublicCommunityInitiative[];
  initialEvents?: PublicEventItem[];
  compact?: boolean;
  showEventsPreview?: boolean;
}

function getImpactPlateCopy(initiative: PublicCommunityInitiative): {
  metric: string;
  label: string;
  eyebrow: string;
} {
  const slug = initiative.slug.toLowerCase();
  const rawMetric = initiative.metric_highlight?.trim() ?? "";
  const metricTokens = rawMetric ? rawMetric.split(/\s+/) : [];
  const cmsMetric = metricTokens[0] || "";
  const cmsLabel = metricTokens.slice(1).join(" ").trim();

  if (slug.includes("water") || slug.includes("typhoon")) {
    return {
      metric: cmsMetric || "100,000+",
      label: cmsLabel || "Cans of emergency drinking water after Typhoon Mawar",
      eyebrow: "Typhoon Relief · Guam",
    };
  }
  if (slug.includes("veteran") || slug.includes("youth")) {
    return {
      metric: cmsMetric || "75+",
      label: cmsLabel || "Years of island community giving across Oceania",
      eyebrow: "Island Heritage & Veterans",
    };
  }
  return {
    metric: cmsMetric || "EST. 1949",
    label: cmsLabel || initiative.title,
    eyebrow: "Island Stewardship",
  };
}

function parseEventDateBadge(iso: string, timezone: string): { month: string; day: string } {
  try {
    const date = new Date(iso);
    const month = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: timezone || "Pacific/Guam",
    }).format(date);
    const day = new Intl.DateTimeFormat("en-US", {
      day: "2-digit",
      timeZone: timezone || "Pacific/Guam",
    }).format(date);
    return { month, day };
  } catch {
    return { month: "TBA", day: "—" };
  }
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
  const [events, setEvents] = useState<PublicEventItem[]>(initialEvents ?? []);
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
  // Homepage events preview shows open all-ages signature events only; 21+ events live on /events behind DOB gate
  const displayedEvents = showEventsPreview
    ? events.filter((event) => !event.age_gate_21).slice(0, 3)
    : [];

  return (
    <section
      id="community-impact"
      aria-labelledby="community-impact-heading"
      className={compact ? "border-t bg-[#f6f5f2] py-14 sm:py-20" : "bg-white py-12 sm:py-16"}
      style={compact ? { borderColor: "var(--ambros-hairline)" } : undefined}
    >
      <div className="ambros-wrap">
        <div className="mb-8 sm:mb-10 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-2.5">
            <p
              className="ambros-display flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              <span
                className="inline-block h-[2px] w-4 shrink-0"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <span>Community Stewardship</span>
            </p>
            <h2
              id="community-impact-heading"
              className="ambros-display text-[clamp(2rem,4.8vw,3.8rem)] font-bold uppercase leading-[0.96] text-[#121212]"
            >
              Giving back to the islands
              <span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h2>
          </div>

          {compact ? (
            <Link
              to="/community"
              className="ambros-display inline-flex items-center gap-1.5 border-b-2 border-[#e22526] pb-1 text-[14px] font-semibold uppercase tracking-[0.12em] text-[#121212] no-underline hover:text-[#e22526]"
            >
              <span>All community work</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6"
          >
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
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
            {displayedInitiatives.map((initiative) => {
              const plate = getImpactPlateCopy(initiative);
              return (
                <article
                  key={initiative.slug}
                  data-testid={`community-card-${initiative.slug}`}
                  className="flex flex-col overflow-hidden rounded-[2px] border border-[#121212]/12 bg-white"
                >
                  <div className="border-b border-[#e4e2dd]">
                    {initiative.media?.url ? (
                      <ArchivalMediaFrame
                        url={initiative.media.url}
                        alt={initiative.media.alt_text}
                        objectKey={initiative.media.object_key}
                        aspectClassName="aspect-[16/10]"
                      />
                    ) : (
                      <ImpactPlate
                        metric={plate.metric}
                        label={plate.label}
                        eyebrow={plate.eyebrow}
                        aspectClassName="aspect-[16/10]"
                      />
                    )}
                  </div>

                  <div className="flex flex-1 flex-col gap-2.5 p-5 sm:p-6">
                    {initiative.metric_highlight ? (
                      <p
                        className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.14em] tabular-nums"
                        style={{ color: "var(--ambros-crimson)" }}
                      >
                        {initiative.metric_highlight}
                      </p>
                    ) : null}

                    <h3 className="ambros-display m-0 text-[clamp(1.4rem,2.1vw,1.8rem)] font-bold uppercase leading-[1.04] text-[#121212]">
                      {initiative.title}
                    </h3>

                    <p className="m-0 text-[15px] leading-[1.58] text-[#4d4a45]">
                      {initiative.body}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {showEventsPreview && displayedEvents.length > 0 ? (
          <div className="mt-12 border-t border-[#121212]/12 pt-10">
            <div className="mb-6 flex flex-wrap items-baseline justify-between gap-4">
              <h3 className="ambros-display m-0 text-[clamp(1.45rem,2.5vw,2rem)] font-bold uppercase leading-none text-[#121212]">
                Upcoming Community Events
              </h3>
              <Link
                to="/events"
                className="ambros-display inline-flex items-center gap-1 border-b-2 border-[#e22526] pb-0.5 text-[13.5px] font-semibold uppercase tracking-[0.12em] text-[#121212] no-underline hover:text-[#e22526]"
              >
                <span>View all events</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 md:gap-5">
              {displayedEvents.map((event) => {
                const badge = parseEventDateBadge(event.starts_at, event.timezone);
                return (
                  <article
                    key={event.slug}
                    data-testid={`home-event-card-${event.slug}`}
                    className="flex gap-4 rounded-[2px] border border-[#121212]/12 bg-white p-5"
                  >
                    {/* Crisp stacked date block */}
                    <div className="flex w-14 shrink-0 flex-col items-center justify-start rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] py-2.5 text-center self-start">
                      <span
                        className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em]"
                        style={{ color: "var(--ambros-crimson)" }}
                      >
                        {badge.month}
                      </span>
                      <span className="ambros-display mt-0.5 text-[28px] font-bold leading-none tabular-nums text-[#121212]">
                        {badge.day}
                      </span>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <h4 className="ambros-display m-0 text-[1.35rem] font-bold uppercase leading-[1.04] text-[#121212]">
                        {event.title}
                      </h4>

                      {event.venue ? (
                        <p className="m-0 inline-flex items-center gap-1.5 text-[13.5px] text-[#5f5c57]">
                          <MapPin
                            className="h-3.5 w-3.5 shrink-0 text-[#e22526]"
                            aria-hidden="true"
                          />
                          <span>{event.venue}</span>
                        </p>
                      ) : null}

                      {event.summary ? (
                        <p className="m-0 text-[14.5px] leading-[1.5] text-[#4d4a45]">
                          {event.summary}
                        </p>
                      ) : null}

                      <div className="mt-auto pt-2">
                        <Link
                          to={`/events/${event.slug}`}
                          className="ambros-display inline-flex items-center gap-1 border-b border-[#e22526] pb-0.5 text-[13.5px] font-semibold uppercase tracking-[0.1em] text-[#121212] no-underline hover:text-[#e22526]"
                        >
                          <span>Event details</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
