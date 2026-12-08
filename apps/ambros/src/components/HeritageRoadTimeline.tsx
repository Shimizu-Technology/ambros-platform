import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, MapPin, RefreshCw } from "lucide-react";
import { AMBROS_PALETTE } from "@ambros/ui-tokens";
import {
  fetchPublicHistoryMilestones,
  type PublicHistoryMilestone,
} from "../lib/historyMilestones";

interface HeritageRoadTimelineProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialMilestones?: PublicHistoryMilestone[];
  reducedMotionOverride?: boolean;
  headingLevel?: "h2" | "h3";
}

function detectReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Custom illustrated Ambros Inc. box delivery truck SVG.
 * Strictly clean matte-black (#121212), Ambros Crimson (#E22526), and crisp white company livery:
 * ZERO beer logos, alcohol marks, or product branding. Decorative (aria-hidden).
 */
export function AmbrosDeliveryTruckSvg({ className = "h-12 w-28" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 180 76"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="ambros-delivery-truck-svg"
    >
      {/* Ground shadow */}
      <ellipse cx="90" cy="69" rx="76" ry="4" fill="#000000" fillOpacity="0.28" />

      {/* Cargo Box — Matte Black with Crimson Livery Stripes */}
      <rect
        x="8"
        y="10"
        width="108"
        height="46"
        rx="2.5"
        fill={AMBROS_PALETTE.black}
        stroke="#2E2E2E"
        strokeWidth="1.5"
      />
      {/* Top Crimson Accent Rail */}
      <rect x="8" y="10" width="108" height="7" rx="1.5" fill={AMBROS_PALETTE.crimson} />
      {/* Lower Crimson Livery Band */}
      <rect x="8" y="45" width="108" height="5" fill={AMBROS_PALETTE.crimson} />

      {/* Clean Geometric Corporate Side Bars */}
      <rect x="18" y="22" width="4" height="19" fill={AMBROS_PALETTE.crimson} />
      <rect x="24" y="22" width="1.5" height="19" fill={AMBROS_PALETTE.white} />

      {/* Company Livery Lettering (Strictly Corporate, Zero Alcohol Marks) */}
      <text
        x="32"
        y="31"
        fill={AMBROS_PALETTE.white}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="11.5"
        letterSpacing="1.3"
      >
        AMBROS INC.
      </text>
      <text
        x="32"
        y="41.5"
        fill="#D8D5CF"
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="600"
        fontSize="7.8"
        letterSpacing="1.6"
      >
        EST. 1949 · GUAM
      </text>

      {/* Cab Chassis Connector */}
      <rect x="116" y="42" width="6" height="14" fill="#2A2A2A" />

      {/* Truck Cab — Ambros Crimson */}
      <path
        d="M120 20H148L165 36V56H120V20Z"
        fill={AMBROS_PALETTE.crimson}
        stroke="#9F1819"
        strokeWidth="1.5"
      />
      {/* Cab Windshield */}
      <path d="M136 24H146.5L158.5 36H136V24Z" fill="#E8ECEF" />
      <path d="M136 24H146.5L158.5 36H136V24Z" fill="#121212" fillOpacity="0.18" />
      {/* Cab Side Window & Door Line */}
      <rect x="124" y="24" width="9" height="12" rx="1" fill="#D9E0E6" />
      <line x1="124" y1="39" x2="132" y2="39" stroke="#FFFFFF" strokeWidth="1.6" />
      {/* Front Grille & Headlight */}
      <rect x="163" y="42" width="5" height="6" rx="1" fill="#F6F5F2" />
      <rect x="158" y="51" width="12" height="5" rx="1" fill={AMBROS_PALETTE.black} />
      {/* Rear Bumper */}
      <rect x="5" y="51" width="10" height="5" rx="1" fill="#2E2E2E" />

      {/* Rear Wheel */}
      <circle cx="38" cy="58" r="10.5" fill="#161616" stroke="#3D3D3D" strokeWidth="2" />
      <circle cx="38" cy="58" r="4.5" fill="#D8D5CF" />
      <circle cx="38" cy="58" r="1.8" fill="#161616" />

      {/* Front Wheel */}
      <circle cx="143" cy="58" r="10.5" fill="#161616" stroke="#3D3D3D" strokeWidth="2" />
      <circle cx="143" cy="58" r="4.5" fill="#D8D5CF" />
      <circle cx="143" cy="58" r="1.8" fill="#161616" />
    </svg>
  );
}

function MilestoneFallbackPlate({
  yearLabel,
  stopLocation,
  stopIndex,
  totalStops,
}: {
  yearLabel: string;
  stopLocation: string;
  stopIndex: number;
  totalStops: number;
}) {
  return (
    <div className="relative flex h-full min-h-[210px] w-full flex-col justify-between overflow-hidden bg-[#181817] p-6 text-white">
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.16) 1px, transparent 1px)",
          backgroundSize: "28px 28px",
        }}
        aria-hidden="true"
      />
      <div className="relative flex items-center justify-between gap-2">
        <span className="ambros-display text-[12px] font-semibold uppercase tracking-[0.18em] text-[#b9b6b0]">
          Archival Route Plate
        </span>
        <span className="ambros-display tabular-nums text-[12px] font-semibold uppercase tracking-[0.16em] text-[#e22526]">
          Stop {String(stopIndex + 1).padStart(2, "0")} / {String(totalStops).padStart(2, "0")}
        </span>
      </div>
      <div className="relative my-4">
        <p className="ambros-display m-0 text-[clamp(2.4rem,4.5vw,3.5rem)] font-bold uppercase leading-[0.9] tabular-nums text-white">
          {yearLabel}
        </p>
        <p className="mt-2 m-0 inline-flex items-center gap-1.5 text-[14px] font-medium text-[#d8d5cf]">
          <MapPin className="h-3.5 w-3.5 text-[#e22526]" aria-hidden="true" />
          <span>{stopLocation}</span>
        </p>
      </div>
      <div
        className="relative h-1 w-16"
        style={{ backgroundColor: "var(--ambros-crimson)" }}
        aria-hidden="true"
      />
    </div>
  );
}

export function HeritageRoadTimeline({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialMilestones,
  reducedMotionOverride,
  headingLevel = "h2",
}: HeritageRoadTimelineProps) {
  const [milestones, setMilestones] = useState<PublicHistoryMilestone[]>(() =>
    initialMilestones !== undefined ? initialMilestones : [],
  );
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(() =>
    initialMilestones !== undefined || skipRemoteFetch ? "loaded" : "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [prefersReduced, setPrefersReduced] = useState<boolean>(
    () => reducedMotionOverride ?? detectReducedMotion(),
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (typeof reducedMotionOverride === "boolean") {
      setPrefersReduced(reducedMotionOverride);
      return;
    }
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReduced(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReduced(event.matches);
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [reducedMotionOverride]);

  useEffect(() => {
    if (initialMilestones !== undefined) {
      setMilestones(initialMilestones);
      setStatus("loaded");
      setErrorMessage(null);
      setActiveIndex(0);
      return;
    }

    if (skipRemoteFetch) {
      setMilestones([]);
      setStatus("loaded");
      setErrorMessage(null);
      return;
    }

    const controller = new AbortController();
    let mounted = true;
    setStatus("loading");
    setErrorMessage(null);

    void fetchPublicHistoryMilestones(apiBaseUrl, controller.signal).then((result) => {
      if (!mounted) return;
      if (result.ok) {
        setMilestones(result.milestones);
        setStatus("loaded");
        setErrorMessage(null);
      } else {
        setMilestones([]);
        setStatus("error");
        setErrorMessage(result.error);
      }
      setActiveIndex(0);
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [apiBaseUrl, initialMilestones, skipRemoteFetch, reloadCount]);

  const safeIndex = milestones.length > 0 ? Math.min(activeIndex, milestones.length - 1) : 0;
  const activeMilestone = milestones[safeIndex] ?? null;
  const progressPercent = milestones.length > 1 ? (safeIndex / (milestones.length - 1)) * 100 : 0;

  const scrollTabIntoView = (index: number) => {
    const tabEl = tabRefs.current[index];
    if (tabEl && typeof tabEl.scrollIntoView === "function") {
      tabEl.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "nearest",
        inline: "center",
      });
    }
  };

  const selectIndex = (next: number, options: { focusTab?: boolean; scrollTab?: boolean } = {}) => {
    if (milestones.length === 0) return;
    const clamped = Math.max(0, Math.min(milestones.length - 1, next));
    setActiveIndex(clamped);
    if (options.focusTab) {
      tabRefs.current[clamped]?.focus();
    }
    if (options.scrollTab) {
      scrollTabIntoView(clamped);
    }
  };

  const handleStopKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      selectIndex(safeIndex + 1, { focusTab: true, scrollTab: true });
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      selectIndex(safeIndex - 1, { focusTab: true, scrollTab: true });
    } else if (event.key === "Home") {
      event.preventDefault();
      selectIndex(0, { focusTab: true, scrollTab: true });
    } else if (event.key === "End") {
      event.preventDefault();
      selectIndex(milestones.length - 1, { focusTab: true, scrollTab: true });
    }
  };

  const HeadingTag = headingLevel;
  const CardHeadingTag = headingLevel === "h3" ? "h4" : "h3";

  return (
    <section
      aria-labelledby="heritage-road-heading"
      data-testid="heritage-road-timeline"
      data-timeline-mode={prefersReduced ? "static" : "interactive"}
      className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-4 sm:p-8 lg:p-10"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e4e2dd] pb-6">
        <div className="space-y-2">
          <p
            className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Guam &amp; Oceania Route · Est. 1949
          </p>
          <HeadingTag
            id="heritage-road-heading"
            className="ambros-display m-0 text-[clamp(1.85rem,4vw,3.1rem)] font-bold uppercase leading-[0.94] text-[#121212]"
          >
            Heritage Delivery Road<span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </HeadingTag>
        </div>

        <div className="flex items-center gap-3">
          {prefersReduced && (
            <AmbrosDeliveryTruckSvg className="hidden sm:block h-10 w-24 shrink-0" />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => selectIndex(safeIndex - 1, { scrollTab: true })}
              disabled={milestones.length <= 1 || safeIndex === 0}
              aria-label="Previous milestone"
              className="ambros-press inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-[2px] border border-[#121212] bg-white px-3 text-[13px] font-semibold uppercase tracking-[0.1em] text-[#121212] disabled:cursor-not-allowed disabled:opacity-40 ambros-display"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Previous</span>
            </button>
            <button
              type="button"
              onClick={() => selectIndex(safeIndex + 1, { scrollTab: true })}
              disabled={milestones.length <= 1 || safeIndex >= milestones.length - 1}
              aria-label="Next milestone"
              className="ambros-press inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-[2px] border border-[#121212] bg-[#121212] px-3 text-[13px] font-semibold uppercase tracking-[0.1em] text-white disabled:cursor-not-allowed disabled:opacity-40 ambros-display"
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Loading State */}
      {status === "loading" ? (
        <div
          data-testid="heritage-loading-state"
          aria-live="polite"
          className="mt-6 flex min-h-[280px] items-center justify-center rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
        >
          <p className="m-0 text-[15px] font-medium text-[#5f5c57]">
            Loading Ambros Inc. heritage timeline…
          </p>
        </div>
      ) : status === "error" ? (
        /* Error State (UX-02 plain English + Retry) */
        <div
          data-testid="heritage-error-state"
          role="alert"
          className="mt-6 flex min-h-[240px] flex-col items-center justify-center gap-4 rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
        >
          <AmbrosDeliveryTruckSvg className="h-12 w-28 opacity-75" />
          <div className="space-y-1.5">
            <p className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.06em] text-[#121212]">
              Heritage timeline temporarily unavailable
            </p>
            <p className="m-0 max-w-[46ch] text-[15px] text-[#5f5c57]">
              {errorMessage ??
                "Unable to load the heritage timeline right now. Please try again in a moment."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadCount((prev) => prev + 1)}
            className="ambros-press inline-flex min-h-11 items-center gap-2 rounded-[2px] border border-[#121212] bg-[#121212] px-5 py-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-white ambros-display"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : milestones.length === 0 ? (
        /* Empty State (UX-02 plain English) */
        <div
          data-testid="heritage-empty-state"
          className="mt-6 flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
        >
          <AmbrosDeliveryTruckSvg className="h-12 w-28 opacity-80" />
          <p className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.06em] text-[#121212]">
            Heritage timeline updates in progress
          </p>
          <p className="m-0 max-w-[44ch] text-[15px] text-[#5f5c57]">
            No heritage milestones are published yet. Check back soon to follow Ambros Inc.&apos;s
            route across Guam and Oceania.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {/* Interactive Highway Route Track (Hidden truck slide under prefers-reduced-motion) */}
          {prefersReduced ? (
            <div
              data-testid="heritage-static-track"
              className="rounded-[2px] border border-[#121212]/15 bg-[#121212] px-4 py-3 text-white"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#d8d5cf] ambros-display">
                <span>Static Milestone Track · Reduced Motion Active</span>
                <span className="tabular-nums text-white">
                  Stop {safeIndex + 1} of {milestones.length}
                </span>
              </div>
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full bg-[#e22526]"
                  style={{ width: `${Math.max(8, progressPercent)}%` }}
                />
              </div>
            </div>
          ) : (
            <div
              data-testid="heritage-road-stage"
              className="relative overflow-hidden rounded-[2px] border border-[#121212] bg-[#121212] px-3 pt-5 pb-4 sm:px-6 sm:pb-5"
            >
              {/* Route Header Indicator */}
              <div className="mb-3 flex items-center justify-between gap-2 text-[11.5px] font-semibold uppercase tracking-[0.16em] text-[#b9b6b0] ambros-display">
                <span className="shrink-0">{milestones[0]?.year_label}</span>
                <span className="min-w-0 truncate tabular-nums text-white">
                  {activeMilestone?.year_label} · {activeMilestone?.stop_location}
                </span>
                <span className="shrink-0">{milestones[milestones.length - 1]?.year_label}</span>
              </div>

              {/* Half-truck inset corridor so 0% and 100% never clip at 360px–390px */}
              <div className="mx-[44px] sm:mx-[56px]">
                {/* Moving Delivery Truck Lane (Composite-only transform) */}
                <div className="relative h-11 w-full sm:h-14">
                  <div
                    data-testid="heritage-truck-track"
                    className="pointer-events-none absolute inset-y-0 left-0 w-full"
                    style={{
                      transform: `translateX(${progressPercent}%)`,
                      transition: "transform 280ms cubic-bezier(0.23, 1, 0.32, 1)",
                    }}
                  >
                    <div className="-ml-[44px] w-[88px] sm:-ml-[56px] sm:w-[112px]">
                      <AmbrosDeliveryTruckSvg className="h-[38px] w-[88px] sm:h-12 sm:w-28" />
                    </div>
                  </div>
                </div>

                {/* Asphalt Roadbed + Dashed Center Stripe + 44x44px Stop Markers */}
                <div className="relative mt-0.5 flex h-11 items-center">
                  <div className="h-2.5 w-full rounded-full bg-[#2a2927]" aria-hidden="true" />
                  <div
                    className="pointer-events-none absolute inset-x-0 top-1/2 -mt-px h-0.5 border-t-2 border-dashed border-[#f6f5f2]/40"
                    aria-hidden="true"
                  />
                  {/* Milestone Route Dots */}
                  <div
                    className={`absolute inset-y-0 -inset-x-[22px] flex items-center ${
                      milestones.length === 1 ? "justify-start" : "justify-between"
                    }`}
                  >
                    {milestones.map((milestone, idx) => {
                      const isActive = idx === safeIndex;
                      const isPassed = idx <= safeIndex;
                      return (
                        <button
                          key={milestone.era_slug}
                          type="button"
                          onClick={() => selectIndex(idx, { scrollTab: true })}
                          aria-label={`Drive to ${milestone.year_label}: ${milestone.title}`}
                          aria-current={isActive ? "step" : undefined}
                          className="group relative flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e22526]"
                        >
                          <span
                            aria-hidden="true"
                            className={`block rounded-full transition-transform duration-200 ${
                              isActive
                                ? "h-4 w-4 bg-[#e22526] ring-4 ring-white/25 scale-110"
                                : isPassed
                                  ? "h-3 w-3 bg-white"
                                  : "h-2.5 w-2.5 bg-[#7a766e]"
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Single-Row Horizontal Snapping Milestone Chips (UI-01: zero flex-wrap) */}
          <div
            role="tablist"
            aria-label="Heritage timeline stops"
            data-scroll-row="true"
            className="flex flex-nowrap gap-2 overflow-x-auto snap-x snap-mandatory pb-2"
          >
            {milestones.map((milestone, idx) => {
              const isSelected = idx === safeIndex;
              return (
                <button
                  key={milestone.era_slug}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  tabIndex={isSelected ? 0 : -1}
                  id={`heritage-tab-${milestone.era_slug}`}
                  aria-selected={isSelected}
                  aria-controls={`heritage-panel-${milestone.era_slug}`}
                  onClick={() => selectIndex(idx)}
                  onKeyDown={handleStopKeyDown}
                  className={`ambros-press shrink-0 snap-start rounded-[2px] border px-4 py-2.5 text-left transition-colors duration-150 ${
                    isSelected
                      ? "border-[#e22526] bg-[#121212] text-white"
                      : "border-[#d8d5cf] bg-white text-[#121212]"
                  }`}
                >
                  <span
                    className={`ambros-display block text-[14px] font-bold uppercase tracking-[0.12em] tabular-nums ${
                      isSelected ? "text-[#e22526]" : "text-[#121212]"
                    }`}
                  >
                    {milestone.year_label}
                  </span>
                  <span
                    className={`block max-w-[18ch] truncate text-[12px] font-medium ${
                      isSelected ? "text-[#d8d5cf]" : "text-[#5f5c57]"
                    }`}
                  >
                    {milestone.stop_location}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active Archival Milestone Card (Reserved min-height prevents control jump — UI-07) */}
          {activeMilestone && (
            <article
              role="tabpanel"
              id={`heritage-panel-${activeMilestone.era_slug}`}
              aria-labelledby={`heritage-tab-${activeMilestone.era_slug}`}
              data-testid="heritage-active-card"
              className="grid min-h-[240px] grid-cols-1 overflow-hidden rounded-[2px] border border-[#e4e2dd] bg-white lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
            >
              <div className="relative bg-[#181817]">
                {activeMilestone.media?.url ? (
                  <img
                    src={activeMilestone.media.url}
                    alt={activeMilestone.media.alt_text}
                    className="h-full min-h-[210px] w-full object-cover"
                  />
                ) : (
                  <MilestoneFallbackPlate
                    yearLabel={activeMilestone.year_label}
                    stopLocation={activeMilestone.stop_location}
                    stopIndex={safeIndex}
                    totalStops={milestones.length}
                  />
                )}
              </div>

              <div className="flex flex-col justify-between gap-4 p-6 sm:p-8">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57] ambros-display">
                    <span
                      className="rounded-[2px] px-2.5 py-0.5 text-white tabular-nums"
                      style={{ backgroundColor: "var(--ambros-crimson)" }}
                    >
                      {activeMilestone.year_label}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#121212]">
                      <MapPin className="h-3.5 w-3.5 text-[#e22526]" aria-hidden="true" />
                      {activeMilestone.stop_location}
                    </span>
                  </div>

                  <CardHeadingTag className="ambros-display m-0 text-[clamp(1.6rem,2.8vw,2.25rem)] font-bold uppercase leading-[0.98] text-[#121212]">
                    {activeMilestone.title}
                  </CardHeadingTag>

                  <p className="m-0 max-w-[58ch] text-[16px] leading-[1.6] text-[#45433f]">
                    {activeMilestone.body}
                  </p>
                </div>

                <div className="flex items-center justify-between border-t border-[#e4e2dd] pt-4 text-[13px] text-[#5f5c57]">
                  <span className="ambros-display font-semibold uppercase tracking-[0.12em] tabular-nums text-[#121212]">
                    Milestone {safeIndex + 1} of {milestones.length}
                  </span>
                  <span>Use arrow keys or stop markers to explore</span>
                </div>
              </div>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
