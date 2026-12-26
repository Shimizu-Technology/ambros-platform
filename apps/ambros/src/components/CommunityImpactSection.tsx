import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MapPin } from "lucide-react";
import {
  DEFAULT_COMMUNITY_INITIATIVES,
  fetchPublicCommunityInitiatives,
  fetchPublicEvents,
  type PublicCommunityInitiative,
  type PublicEventItem,
} from "../lib/communityEvents";
import { inferMediaFraming } from "./ArchivalMediaFrame";
import { Reveal } from "./Reveal";

export interface CommunityImpactSectionProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialInitiatives?: PublicCommunityInitiative[];
  initialEvents?: PublicEventItem[];
  compact?: boolean;
  labelledBy?: string;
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
      metric: cmsMetric || "Guam",
      label: cmsLabel,
      eyebrow: "Island Heritage & Veterans",
    };
  }
  return {
    metric: cmsMetric || "Community",
    label: cmsLabel || initiative.title,
    eyebrow: "Island stewardship",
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
  labelledBy,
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
  // The homepage preview shows all-ages events only (a family-and-history homepage); events for
  // adults 21 and over are listed on /events, which has no age gate (spec v8 §4.0).
  const displayedEvents = showEventsPreview
    ? events.filter((event) => !event.age_gate_21).slice(0, 3)
    : [];

  const StoryHeading = labelledBy ? "h2" : "h3";
  const stateCard = labelledBy ? "card" : "card mt-10";
  return (
    <section
      id="community"
      aria-labelledby={labelledBy ?? "community-impact-heading"}
      className={compact ? "section" : "section section--tight"}
    >
      <div className="wrap">
        {!labelledBy && (
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
            <Reveal className="sec-head">
              <p className="kicker">Community</p>
              <h2 id="community-impact-heading" className="h2">
                We live here too.
              </h2>
            </Reveal>
            {compact ? (
              <Link to="/community" className="text-link text-link--cta">
                <span>All community work</span>
                <span aria-hidden="true">→</span>
              </Link>
            ) : null}
          </div>
        )}

        {loading ? (
          <div role="status" aria-live="polite" className="give">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="give-item">
                <div className="print-mat">
                  <div className="aspect-[4/3] animate-pulse bg-paper-2" />
                </div>
                <div className="h-8 w-28 animate-pulse bg-paper-2" />
                <div className="h-14 w-full animate-pulse bg-paper-2" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div role="alert" className={`${stateCard} p-6 text-ink`}>
            <p className="m-0 font-semibold">{error}</p>
          </div>
        ) : displayedInitiatives.length === 0 ? (
          <div className={`${stateCard} p-8 text-center`}>
            <p className="m-0 text-[16px] text-ink-2">
              Community initiatives will be posted here soon.
            </p>
          </div>
        ) : (
          <ul className="give">
            {displayedInitiatives.map((initiative) => {
              const plate = getImpactPlateCopy(initiative);
              const framing = initiative.media?.url
                ? inferMediaFraming(initiative.media.object_key ?? initiative.media.url)
                : null;
              const isPhoto = framing?.presentation === "photo";
              return (
                <Reveal as="li" key={initiative.slug} className="give-item">
                  <article
                    data-testid={`community-card-${initiative.slug}`}
                    className="grid content-start gap-4"
                  >
                    <figure className="print">
                      <div className="print-mat">
                        {initiative.media?.url && isPhoto ? (
                          <img
                            src={initiative.media.url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            style={
                              framing?.focalPoint
                                ? { objectPosition: framing.focalPoint }
                                : undefined
                            }
                          />
                        ) : initiative.media?.url ? (
                          // Logos and marks (e.g. the i*recycle logo) sit centered on the mat.
                          <div
                            className="give-mark"
                            data-media-presentation={framing?.presentation ?? "mark_light"}
                          >
                            <img
                              src={initiative.media.url}
                              alt={initiative.media.alt_text}
                              loading="lazy"
                              decoding="async"
                            />
                          </div>
                        ) : (
                          <div className="aspect-[4/3]">
                            <div className="plate" data-testid="impact-plate">
                              <span className="label">{plate.eyebrow}</span>
                              <strong className="plate-big">{plate.metric}</strong>
                              {plate.label ? (
                                <span className="plate-small">{plate.label}</span>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>
                      {isPhoto && initiative.media?.alt_text?.trim() ? (
                        <figcaption className="print-cap">{initiative.media.alt_text}</figcaption>
                      ) : null}
                    </figure>
                    {initiative.media?.url && initiative.metric_highlight ? (
                      <p className="give-metric">
                        <span className="num">{plate.metric}</span>
                        {plate.label && plate.label !== initiative.title ? (
                          <span className="label">{plate.label}</span>
                        ) : null}
                      </p>
                    ) : null}
                    <StoryHeading className="h3">{initiative.title}</StoryHeading>
                    <p>{initiative.body}</p>
                  </article>
                </Reveal>
              );
            })}
          </ul>
        )}

        {showEventsPreview && displayedEvents.length > 0 ? (
          <div className="mt-16 border-t border-line pt-10">
            <div className="mb-6 flex flex-wrap items-baseline justify-between gap-4">
              <h3 className="h3">Upcoming community events</h3>
              <Link to="/events" className="text-link text-link--cta">
                <span>All events</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {displayedEvents.map((event) => {
                const badge = parseEventDateBadge(event.starts_at, event.timezone);
                return (
                  <article
                    key={event.slug}
                    data-testid={`home-event-card-${event.slug}`}
                    className="card flex gap-4 p-5"
                  >
                    <div className="flex w-14 shrink-0 flex-col items-center self-start border-r border-line pr-4 text-center">
                      <span className="label text-red-ink">{badge.month}</span>
                      <span className="num mt-1 text-[28px] text-ink">{badge.day}</span>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <h4 className="h3 text-[1.2rem]">{event.title}</h4>
                      {event.venue ? (
                        <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                          <MapPin
                            className="h-3.5 w-3.5 shrink-0 text-red-ink"
                            aria-hidden="true"
                          />
                          <span>{event.venue}</span>
                        </p>
                      ) : null}
                      {event.summary ? (
                        <p className="m-0 text-[15px] leading-[1.5] text-ink-2">{event.summary}</p>
                      ) : null}
                      <div className="mt-auto pt-2">
                        <Link
                          to={`/events/${event.slug}`}
                          className="text-link text-link--cta text-[15px]"
                        >
                          Event details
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
