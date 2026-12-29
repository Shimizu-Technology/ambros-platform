import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Calendar, FileText, MapPin } from "lucide-react";
import {
  fetchPublicEventDetail,
  formatEventSchedule,
  type PublicEventDetailResponse,
} from "../lib/communityEvents";
import { applyNoindex } from "../lib/noindex";
import { applyDocumentOgMeta } from "../lib/ogMeta";
import { usePageTitle } from "../lib/pageTitle";

export interface EventDetailPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEventDetail?: PublicEventDetailResponse | null;
}

/**
 * Spec v8 §4.0: no age gate on Ambros. A 21+ event opens like any other; its eligibility row
 * says who may attend. Event photos keep the open-corporate rule on the API (no alcohol imagery).
 */
export function EventDetailPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEventDetail,
}: EventDetailPageProps) {
  const { slug = "" } = useParams<{ slug: string }>();

  const [detail, setDetail] = useState<PublicEventDetailResponse | null>(
    initialEventDetail ?? null,
  );
  const [loading, setLoading] = useState(!initialEventDetail);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (initialEventDetail) {
      setDetail(initialEventDetail);
      setLoading(false);
      setNotFound(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;

    setLoading(true);
    setNotFound(false);
    setError(null);

    const load = async () => {
      const result = await fetchPublicEventDetail(
        slug,
        skipRemoteFetch ? "" : apiBaseUrl,
        controller.signal,
      );
      if (!active) return;

      setDetail(result.data);
      setNotFound(result.notFound);
      setError(result.error);
      setLoading(false);
    };

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [slug, apiBaseUrl, skipRemoteFetch, initialEventDetail, retryCount]);

  // Update document metadata and restore previous title/meta tags cleanly on unmount.
  useEffect(() => {
    if (!detail) return;
    return applyDocumentOgMeta({
      title: detail.og.title,
      description: detail.og.description,
      ogImage: detail.og.image_url ?? null,
    });
  }, [detail]);

  usePageTitle(notFound ? "Event not found" : null);

  // A not-found page isn't something to index; the page's own robots tag comes back after.
  useEffect(() => {
    if (!notFound) return undefined;
    return applyNoindex(document);
  }, [notFound]);

  if (loading) {
    return (
      <section
        data-testid="event-detail-loading"
        // A screen tall so the footer starts below the fold and doesn't jump when the page loads.
        className="ambros-wrap page-top pb-16 space-y-4 min-h-[var(--vh-stable)]"
        role="status"
        aria-live="polite"
      >
        <div className="h-6 w-40 animate-pulse bg-paper-2" />
        <div className="h-12 w-2/3 animate-pulse bg-paper-2" />
        <div className="h-44 w-full animate-pulse bg-paper-2" />
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="ambros-wrap page-top pb-16 min-h-[var(--vh-stable)]">
        <div className="max-w-xl">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Event not found.
          </h1>
          <p className="mt-3 text-[15.5px] text-ink-2">
            This event may have ended or been removed. Browse all upcoming Ambros Inc. events below.
          </p>
          <Link to="/events" className="ambros-btn mt-6">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Events</span>
          </Link>
        </div>
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section className="ambros-wrap page-top pb-16 min-h-[var(--vh-stable)]">
        <div role="alert" className="max-w-xl">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Unable to load event
          </h1>
          <p className="mt-3 text-[15.5px] text-ink-2">
            {error ?? "We could not load this event right now. Please try again."}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="ambros-btn ambros-btn--red"
            >
              Retry
            </button>
            <Link to="/events" className="ambros-btn ambros-btn--line">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Events</span>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const { event } = detail;
  const next = event.ended ? event.next_event : null;

  return (
    <article data-testid="event-detail-content">
      <section className="page-band text-ink">
        <div className="ambros-wrap">
          <Link to="/events" className="back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All events</span>
          </Link>

          {event.branch ? (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <span className="ambros-display text-[12.5px] font-semibold uppercase tracking-[0.14em] text-kraft-ink">
                {event.branch.name}
              </span>
            </div>
          ) : null}

          <h1 className="ambros-display m-0 mt-4 text-[clamp(2.3rem,5.8vw,4.6rem)] font-bold uppercase leading-[1.06] [overflow-wrap:anywhere] text-ink">
            {event.title}
          </h1>

          {event.ended ? (
            <div
              role="status"
              data-testid="event-ended"
              className="mt-5 max-w-xl border-l-4 border-red bg-paper-2 px-4 py-3 text-[15px] text-ink"
            >
              <p className="m-0 font-semibold">This event has ended.</p>
              <p className="m-0 mt-1 text-ink-2">
                {next ? "It's on again soon. " : "See what's coming up next. "}
                {next ? (
                  <Link
                    className="font-semibold text-red-ink underline"
                    to={`/events/${next.slug}`}
                  >
                    {next.title}
                  </Link>
                ) : (
                  <Link className="font-semibold text-red-ink underline" to="/events">
                    Upcoming events
                  </Link>
                )}
              </p>
            </div>
          ) : null}

          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-ink-2">
            <span className="inline-flex items-center gap-2">
              <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formatEventSchedule(event.starts_at, event.ends_at, event.timezone)}</span>
            </span>
            {event.venue ? (
              <span className="inline-flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{event.venue}</span>
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <div className="ambros-wrap py-10 sm:py-14">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
          <div className="space-y-6">
            {event.media?.url ? (
              <div className="overflow-hidden rounded-[2px]">
                <img
                  src={event.media.url}
                  fetchPriority="high"
                  sizes="(min-width: 1280px) 738px, (min-width: 1200px) calc((100vw - 120px) * 7 / 11), (min-width: 64rem) calc((100vw - 104px) * 7 / 11), (min-width: 700px) calc(100vw - 64px), calc(100vw - 32px)"
                  alt={event.media.alt_text}
                  className="max-h-[460px] w-full object-cover"
                />
              </div>
            ) : null}

            <div className="space-y-4">
              <h2 className="ambros-display m-0 text-[1.6rem] font-bold uppercase text-ink">
                About this event
              </h2>
              <p className="m-0 text-[16.5px] leading-[1.65] text-ink/85">{event.summary}</p>
            </div>
          </div>

          <aside className="space-y-5">
            <div className="hair-section space-y-4">
              <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-ink">
                Event information
              </h2>

              <dl className="m-0 space-y-3 text-[14.5px]">
                <div>
                  <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                    When
                  </dt>
                  <dd className="m-0 mt-0.5 text-ink">
                    {formatEventSchedule(event.starts_at, event.ends_at, event.timezone)}
                  </dd>
                </div>
                {event.venue ? (
                  <div>
                    <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                      Venue
                    </dt>
                    <dd className="m-0 mt-0.5 text-ink">{event.venue}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                    Eligibility
                  </dt>
                  <dd className="m-0 mt-0.5 text-ink">
                    {event.age_gate_21
                      ? "Adults 21 and over · Enjoy responsibly"
                      : "Open to all ages"}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3 pt-2">
                {event.partner_link_url ? (
                  <a
                    href={event.partner_link_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--red w-full"
                  >
                    <span>Event registration &amp; info</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                ) : null}
                {event.rules_pdf_url ? (
                  <a
                    href={event.rules_pdf_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--line w-full"
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <span>Official rules (PDF)</span>
                  </a>
                ) : null}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </article>
  );
}
