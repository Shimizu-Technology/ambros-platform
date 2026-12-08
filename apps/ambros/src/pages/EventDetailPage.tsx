import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Calendar, FileText, MapPin, ShieldCheck } from "lucide-react";
import {
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_PASSED_EVENT,
  AGE_GATE_STYLES,
  AMBROS_AGE_GATE_CONFIG,
  attachAgeGate,
  readAgeGateCookie,
  type AgeGateConfig,
  type AgeGateState,
} from "@ambros/age-gate";
import {
  fetchPublicEventDetail,
  formatEventSchedule,
  type PublicEventDetailResponse,
} from "../lib/communityEvents";
import type { PublicSiteSettings } from "../lib/siteSettings";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

function ensureAgeGateStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("ambros-age-gate-styles")) return;
  const style = document.createElement("style");
  style.id = "ambros-age-gate-styles";
  style.textContent = AGE_GATE_STYLES;
  document.head.appendChild(style);
}

function upsertMetaTag(
  selector: string,
  attrName: "name" | "property",
  attrValue: string,
  content: string,
): () => void {
  if (typeof document === "undefined") return () => {};
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  const existed = Boolean(tag);
  const previousContent = tag?.getAttribute("content") ?? null;
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attrName, attrValue);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);

  return () => {
    if (!tag) return;
    if (!existed) {
      tag.remove();
    } else if (previousContent === null) {
      tag.removeAttribute("content");
    } else {
      tag.setAttribute("content", previousContent);
    }
  };
}

export interface EventDetailPageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialEventDetail?: PublicEventDetailResponse | null;
}

export function EventDetailPage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialEventDetail,
}: EventDetailPageProps) {
  const { slug = "" } = useParams<{ slug: string }>();

  const gateConfig = useMemo<AgeGateConfig>(
    () => ({
      ...AMBROS_AGE_GATE_CONFIG,
      copyVersion: siteSettings.age_gate_copy_version,
      isPreview: IS_PREVIEW,
      subtitle: "You must be 21 or older to view this 21+ event.",
      lockoutLinks: [{ label: "Return to Ambros Events", href: "/events" }],
    }),
    [siteSettings.age_gate_copy_version],
  );

  const [detail, setDetail] = useState<PublicEventDetailResponse | null>(
    initialEventDetail ?? null,
  );
  const [loading, setLoading] = useState(!initialEventDetail);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ageGateState, setAgeGateState] = useState<AgeGateState>(() =>
    typeof document !== "undefined"
      ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
      : "pending",
  );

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
  }, [slug, apiBaseUrl, skipRemoteFetch, initialEventDetail]);

  // Compliance invariant: start gated while loading before API confirms age_gate_21: false,
  // and remain gated whenever event.age_gate_21 === true.
  const requiresAgeGate = loading || detail?.event.age_gate_21 === true;
  const isBlockedByGate = requiresAgeGate && ageGateState !== "ok";

  // Update document metadata (including "21+ · Enjoy responsibly" OG metadata for 21+ events)
  // and restore previous title/meta tags cleanly on unmount.
  useEffect(() => {
    if (!detail || typeof document === "undefined") return;
    const previousTitle = document.title;
    document.title = detail.og.title;
    const restoreDescription = upsertMetaTag(
      'meta[name="description"]',
      "name",
      "description",
      detail.og.description,
    );
    const restoreOgTitle = upsertMetaTag(
      'meta[property="og:title"]',
      "property",
      "og:title",
      detail.og.title,
    );
    const restoreOgDescription = upsertMetaTag(
      'meta[property="og:description"]',
      "property",
      "og:description",
      detail.og.description,
    );

    return () => {
      document.title = previousTitle;
      restoreDescription();
      restoreOgTitle();
      restoreOgDescription();
    };
  }, [detail]);

  // Mount/unmount shared @ambros/age-gate opaque overlay when blocked and mark #app inert
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;

    const appRootId = gateConfig.appRootId ?? "app";
    const clearGateDom = () => {
      const existingGate = document.getElementById("age-gate");
      if (existingGate) existingGate.remove();
      const appRoot = document.getElementById(appRootId);
      if (appRoot) appRoot.removeAttribute("inert");
    };

    const currentCookieState = readAgeGateCookie(
      gateConfig.cookieName,
      gateConfig.copyVersion,
      document,
    );
    if (currentCookieState !== ageGateState) {
      setAgeGateState(currentCookieState);
    }

    if (!requiresAgeGate || currentCookieState === "ok") {
      clearGateDom();
      return;
    }

    ensureAgeGateStyles();

    const controller = attachAgeGate(gateConfig);
    controller.open();

    const onPassed = () => {
      setAgeGateState("ok");
      clearGateDom();
    };

    const onLocked = () => {
      setAgeGateState("restricted");
    };

    window.addEventListener(AGE_GATE_PASSED_EVENT, onPassed);
    window.addEventListener(AGE_GATE_LOCKED_EVENT, onLocked);

    return () => {
      window.removeEventListener(AGE_GATE_PASSED_EVENT, onPassed);
      window.removeEventListener(AGE_GATE_LOCKED_EVENT, onLocked);
      controller.destroy();
      clearGateDom();
    };
  }, [requiresAgeGate, ageGateState, gateConfig]);

  // While gated (either loading before API confirms age_gate_21:false, or confirmed 21+ before pass),
  // render ZERO event details and ZERO alcohol imagery.
  if (isBlockedByGate) {
    return (
      <section
        data-testid="event-detail-gated-placeholder"
        aria-label="Age verification required"
        className="ambros-wrap py-20 text-center"
      >
        <p className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
          {siteSettings.responsible_drinking_notice}
        </p>
        <p className="mt-3 mb-0 text-[16px] text-[#5f5c57]">
          Verifying age eligibility before displaying event details.
        </p>
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="ambros-wrap py-16">
        <div className="max-w-xl rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-8">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-[#121212]">
            Event not found
          </h1>
          <p className="mt-3 text-[15.5px] text-[#5f5c57]">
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
      <section className="ambros-wrap py-16">
        <div
          role="alert"
          className="max-w-xl rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-8"
        >
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-[#121212]">
            Unable to load event
          </h1>
          <p className="mt-3 text-[15.5px] text-[#5f5c57]">
            {error ?? "We could not load this event right now. Please try again."}
          </p>
          <Link to="/events" className="ambros-btn mt-6">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Events</span>
          </Link>
        </div>
      </section>
    );
  }

  const { event } = detail;

  return (
    <article data-testid="event-detail-content">
      <section
        className="py-12 sm:py-16 text-white"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap">
          <Link
            to="/events"
            className="ambros-display inline-flex items-center gap-2 text-[13.5px] font-semibold uppercase tracking-[0.14em] text-[#d8d5cf] no-underline hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Community &amp; Events</span>
          </Link>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {event.age_gate_21 ? (
              <span className="ambros-display inline-flex items-center gap-1.5 rounded-[2px] bg-[#e22526] px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{siteSettings.responsible_drinking_notice}</span>
              </span>
            ) : (
              <span className="ambros-display inline-flex items-center rounded-[2px] bg-white/15 px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white">
                Open Community Event
              </span>
            )}
            {event.branch ? (
              <span className="ambros-display text-[12.5px] font-semibold uppercase tracking-[0.14em] text-[#b9b6b0]">
                {event.branch.name}
              </span>
            ) : null}
          </div>

          <h1 className="ambros-display m-0 mt-4 text-[clamp(2.3rem,5.8vw,4.6rem)] font-bold uppercase leading-[0.92] text-white">
            {event.title}
          </h1>

          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-[#d8d5cf]">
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
              <div className="overflow-hidden rounded-[2px] border border-[#121212]/15 bg-[#121212]">
                <img
                  src={event.media.url}
                  alt={event.media.alt_text}
                  className="max-h-[460px] w-full object-cover"
                />
              </div>
            ) : null}

            <div className="space-y-4">
              <h2 className="ambros-display m-0 text-[1.6rem] font-bold uppercase text-[#121212]">
                About This Event
              </h2>
              <p className="m-0 text-[16.5px] leading-[1.65] text-[#121212]/85">{event.summary}</p>
            </div>
          </div>

          <aside className="space-y-5">
            <div className="rounded-[2px] border border-[#121212]/15 bg-[#f6f5f2] p-6 space-y-4">
              <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-[#121212]">
                Event Information
              </h2>

              <dl className="m-0 space-y-3 text-[14.5px]">
                <div>
                  <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                    When
                  </dt>
                  <dd className="m-0 mt-0.5 text-[#121212]">
                    {formatEventSchedule(event.starts_at, event.ends_at, event.timezone)}
                  </dd>
                </div>
                {event.venue ? (
                  <div>
                    <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                      Venue
                    </dt>
                    <dd className="m-0 mt-0.5 text-[#121212]">{event.venue}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="ambros-display text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                    Eligibility
                  </dt>
                  <dd className="m-0 mt-0.5 text-[#121212]">
                    {event.age_gate_21 ? "Adults 21+ only · Enjoy responsibly" : "Open to all ages"}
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
                    <span>Event Registration &amp; Info</span>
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
                    <span>Official Rules (PDF)</span>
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
