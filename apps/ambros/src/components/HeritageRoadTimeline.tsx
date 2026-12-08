import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, MapPin, RefreshCw } from "lucide-react";
import { AMBROS_PALETTE } from "@ambros/ui-tokens";
import {
  fetchPublicHistoryMilestones,
  type PublicHistoryMilestone,
} from "../lib/historyMilestones";
import { ArchivalMediaFrame, AwardPlaque, ImpactPlate } from "./ArchivalMediaFrame";
import { GuamVillageRouteMap } from "./GuamVillageRouteMap";

interface HeritageRoadTimelineProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialMilestones?: PublicHistoryMilestone[];
  onMilestonesLoaded?: (milestones: PublicHistoryMilestone[]) => void;
  reducedMotionOverride?: boolean;
  headingLevel?: "h2" | "h3";
  eyebrow?: string;
  heading?: string;
}

function detectReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function shortenStopLabel(stopLocation: string): string {
  return stopLocation
    .replace("Harmon, Guam & Pago Pago, AS", "Harmon & Pago Pago")
    .replace("Ypao Road, Tamuning", "Ypao Rd · Tamuning")
    .replace("Malakal, Koror, Palau", "Koror, Palau")
    .replace("Guam Schools & Villages", "Guam Schools")
    .replace("Guam & Chuuk (FSM)", "Guam & Micronesia")
    .replace("All Four Island Hubs", "All Four Hubs")
    .replace(", Guam", "");
}

/**
 * Custom illustrated Ambros Inc. cab-over-engine (COE) commercial box truck SVG.
 * Crisp white cargo box, Ambros Crimson livery stripe + slingstone emblem, matte-black chassis,
 * and rotating 5-lug wheels synced with travel distance. ZERO alcohol or tobacco marks.
 */
export function AmbrosDeliveryTruckSvg({
  className = "h-[48px] w-[120px] sm:h-[67px] sm:w-[168px]",
  wheelRotationDeg = 0,
  prefersReduced = false,
}: {
  className?: string;
  wheelRotationDeg?: number;
  prefersReduced?: boolean;
}) {
  const wheelStyle = {
    transform: `rotate(${prefersReduced ? 0 : wheelRotationDeg}deg)`,
    transition: prefersReduced ? "none" : "transform 480ms cubic-bezier(0.65, 0, 0.35, 1)",
  };

  return (
    <svg
      viewBox="0 0 244 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="ambros-delivery-truck-svg"
    >
      {/* Ground shadow flush with asphalt */}
      <ellipse cx="122" cy="92.5" rx="106" ry="2.6" fill="#000000" fillOpacity="0.45" />

      {/* Continuous steel chassis rail */}
      <rect x="14" y="73" width="200" height="7" fill="#1A1A1A" />

      {/* Insulated White Cargo Box */}
      <rect x="10" y="12" width="150" height="64" rx="3" fill={AMBROS_PALETTE.white} />
      {/* Brushed aluminum top roof rail */}
      <rect x="10" y="12" width="150" height="4" rx="2" fill="#E4E2DD" />

      {/* Crimson Speed-Chevron Livery Stripe */}
      <path d="M10 54H124L138 40H160V48H142L128 62H10Z" fill={AMBROS_PALETTE.crimson} />
      {/* Lower Matte-Black Accent Rule */}
      <path d="M10 65H131L127 69H10Z" fill={AMBROS_PALETTE.black} />

      {/* Rear panel seam & amber roof clearance markers */}
      <line x1="15" y1="17" x2="15" y2="74" stroke="#D8D5CF" />
      <rect x="12" y="13" width="4" height="2" rx="0.5" fill="#F5A524" />
      <rect x="154" y="13" width="4" height="2" rx="0.5" fill="#F5A524" />

      {/* Geometric Ambros Slingstone Crest & Wordmark (Strictly Corporate, Zero Alcohol Marks) */}
      <g transform="translate(34 32)">
        <path d="M0-14L13 0 0 14-13 0Z" fill={AMBROS_PALETTE.black} />
        <path d="M0-14L13 0 0 14Z" fill={AMBROS_PALETTE.crimson} />
        <rect
          x="-15"
          y="-3.6"
          width="30"
          height="7.2"
          rx="1"
          fill={AMBROS_PALETTE.white}
          stroke={AMBROS_PALETTE.black}
          strokeWidth="1.2"
        />
      </g>
      <text
        x="54"
        y="39"
        fill={AMBROS_PALETTE.black}
        fontFamily="Oswald, 'Arial Narrow', sans-serif"
        fontWeight="700"
        fontSize="19"
        letterSpacing="1.6"
      >
        AMBROS
      </text>

      {/* Under-body frame guard */}
      <rect x="62" y="76" width="96" height="3" fill="#2A2A2A" />

      {/* Aerodynamic Cab Roof Fairing */}
      <path d="M164 26L170 14H200L206 26Z" fill="#B81D1E" />

      {/* COE Cab Body — Ambros Crimson */}
      <path d="M162 26H208Q216 26 219 33L225 56V80H162Z" fill={AMBROS_PALETTE.crimson} />
      <path d="M162 62H225V80H162Z" fill="#B81D1E" />

      {/* Raked Windshield + Subtle Glass Sheen */}
      <path d="M200 30H210Q213.5 30 215 34L219.5 52H200Z" fill="#1D2B34" />
      <path d="M205 30H209L203 52H199Z" fill="#FFFFFF" fillOpacity="0.14" />

      {/* Side Door Window + Subtle Sheen */}
      <rect x="176" y="31" width="20" height="19" rx="2" fill="#1D2B34" />
      <path d="M182 31H186L180 50H176Z" fill="#FFFFFF" fillOpacity="0.12" />

      {/* Cab Door Seams & Handle */}
      <path d="M172 29V74M198 29V62" stroke="#9F1819" />
      <rect x="189" y="55" width="6" height="2" rx="1" fill={AMBROS_PALETTE.black} />

      {/* Side-View Mirror */}
      <path d="M218 35L228 31" stroke="#3A3A3A" strokeWidth="2" />
      <rect x="226.5" y="25" width="4" height="12" rx="1" fill="#3A3A3A" />

      {/* Headlight, Amber Signal, Grille & Front Bumper */}
      <rect x="219.5" y="59" width="6" height="5" rx="1" fill="#F6F5F2" />
      <rect x="220" y="65" width="5.5" height="2" fill="#F5A524" />
      <path d="M221 69h5M221 72h5M221 75h5" stroke={AMBROS_PALETTE.black} strokeWidth="1.2" />
      <rect x="160" y="78" width="68" height="6" rx="1.5" fill={AMBROS_PALETTE.black} />
      <rect x="176" y="76" width="14" height="3" fill="#2A2A2A" />

      {/* Wheel Arch Cutouts */}
      <circle cx="52" cy="80" r="15" fill="#0E0E0E" />
      <circle cx="200" cy="80" r="15" fill="#0E0E0E" />

      {/* Rear Wheel (5-lug brushed hub) */}
      <g className="ambros-truck-wheel" style={wheelStyle}>
        <circle cx="52" cy="80" r="12.5" fill="#161616" stroke="#2B2B2B" />
        <circle cx="52" cy="80" r="7" fill="#A8A49C" />
        <circle cx="52" cy="80" r="4.6" fill="#6B6862" />
        <circle cx="52" cy="80" r="2" fill="#D8D5CF" />
        <g fill="#D8D5CF">
          <circle cx="52" cy="76.6" r="0.9" />
          <circle cx="55.2" cy="79" r="0.9" />
          <circle cx="54" cy="82.8" r="0.9" />
          <circle cx="50" cy="82.8" r="0.9" />
          <circle cx="48.8" cy="79" r="0.9" />
        </g>
      </g>

      {/* Front Wheel (5-lug brushed hub) */}
      <g className="ambros-truck-wheel" style={wheelStyle}>
        <circle cx="200" cy="80" r="12.5" fill="#161616" stroke="#2B2B2B" />
        <circle cx="200" cy="80" r="7" fill="#A8A49C" />
        <circle cx="200" cy="80" r="4.6" fill="#6B6862" />
        <circle cx="200" cy="80" r="2" fill="#D8D5CF" />
        <g fill="#D8D5CF">
          <circle cx="200" cy="76.6" r="0.9" />
          <circle cx="203.2" cy="79" r="0.9" />
          <circle cx="202" cy="82.8" r="0.9" />
          <circle cx="198" cy="82.8" r="0.9" />
          <circle cx="196.8" cy="79" r="0.9" />
        </g>
      </g>
    </svg>
  );
}

function renderMilestoneMedia(milestone: PublicHistoryMilestone) {
  const key = `${milestone.era_slug} ${milestone.media?.object_key ?? ""}`.toLowerCase();

  // 1949 founding stop renders a crisp typographic plate so Ambrosio's portrait isn't duplicated right below Founder section
  if (key.includes("1949-guam-founding")) {
    return (
      <ImpactPlate
        metric="500 CASES"
        label="First shipment · East Hagåtña tin shack"
        eyebrow="August 30, 1949 · Founding Milestone"
        aspectClassName="aspect-[16/10]"
      />
    );
  }

  // Render crisp typographic AwardPlaque for the 1984 Export Wholesaler award instead of cropped PNG
  if (key.includes("1984-export") || key.includes("award-1984")) {
    return (
      <AwardPlaque
        year="1984"
        organization="Anheuser-Busch International"
        title="Export Wholesaler of the Year"
        compact
      />
    );
  }

  // Render crisp typographic AwardPlaque for the 1998 Guam Business Hall of Fame (replaces source cert typo)
  if (key.includes("1998-hall-of-fame") || key.includes("gcoc-cert")) {
    return (
      <AwardPlaque
        year="1998"
        organization="Guam Chamber of Commerce · May 9, 1998"
        title="Business Hall of Fame Laureate · Ambrosio T. Shimizu"
        compact
      />
    );
  }

  if (milestone.media?.url) {
    return (
      <ArchivalMediaFrame
        url={milestone.media.url}
        alt={milestone.media.alt_text}
        objectKey={milestone.media.object_key}
        aspectClassName="aspect-[16/10]"
      />
    );
  }

  return null;
}

export function HeritageRoadTimeline({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialMilestones,
  onMilestonesLoaded,
  reducedMotionOverride,
  headingLevel = "h2",
  eyebrow = "Our route · 1949 → today",
  heading = "Five homes on Guam. Four island companies",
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
  const onMilestonesLoadedRef = useRef(onMilestonesLoaded);
  onMilestonesLoadedRef.current = onMilestonesLoaded;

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
      onMilestonesLoadedRef.current?.(initialMilestones);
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
        onMilestonesLoadedRef.current?.(result.milestones);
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
  const wheelRotationDeg = Math.round(progressPercent * 5.4);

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
  const milestoneVisual = activeMilestone ? renderMilestoneMedia(activeMilestone) : null;

  return (
    <div
      data-testid="heritage-road-timeline"
      data-timeline-mode={prefersReduced ? "static" : "interactive"}
      className="flex flex-col gap-6 sm:gap-8"
    >
      {/* Single Clean Header (no nested outer stone cards, no stranded top arrows) */}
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
          <span>{eyebrow}</span>
        </p>
        <HeadingTag
          id="heritage-road-heading"
          className="ambros-display text-[clamp(2rem,4.8vw,3.8rem)] font-bold uppercase leading-[0.94] text-[#121212]"
        >
          {heading}
          <span style={{ color: "var(--ambros-crimson)" }}>.</span>
        </HeadingTag>
      </div>

      {/* Loading State */}
      {status === "loading" ? (
        <div
          data-testid="heritage-loading-state"
          aria-live="polite"
          className="flex min-h-[280px] items-center justify-center rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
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
          className="flex min-h-[240px] flex-col items-center justify-center gap-4 rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
        >
          <AmbrosDeliveryTruckSvg className="h-12 w-[120px] opacity-80" prefersReduced />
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
            className="ambros-btn"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : milestones.length === 0 ? (
        /* Empty State (UX-02 plain English) */
        <div
          data-testid="heritage-empty-state"
          className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-[2px] border border-[#e4e2dd] bg-white p-8 text-center"
        >
          <AmbrosDeliveryTruckSvg className="h-12 w-[120px] opacity-80" prefersReduced />
          <p className="ambros-display m-0 text-[18px] font-bold uppercase tracking-[0.06em] text-[#121212]">
            Heritage timeline updates in progress
          </p>
          <p className="m-0 max-w-[44ch] text-[15px] text-[#5f5c57]">
            No heritage milestones are published yet. Check back soon to follow Ambros Inc.&apos;s
            route across Guam and Oceania.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-7">
          {/* Single semantic tablist: desktop spans top full-width (order-1); mobile sits cleanly between Map card & Story panel (order-2) */}
          <div
            role="tablist"
            aria-label="Heritage timeline stops"
            data-scroll-row="true"
            className="ambros-no-scrollbar ambros-era-rail min-w-0 w-full order-2 lg:order-1 lg:col-span-2 flex flex-nowrap gap-2 overflow-x-auto snap-x snap-mandatory pb-1"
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
                  className={`ambros-press shrink-0 snap-start whitespace-nowrap rounded-[2px] border px-3.5 py-2 sm:px-4 sm:py-2.5 text-left transition-colors duration-150 ${
                    isSelected
                      ? "border-[#e22526] bg-[#121212] text-white"
                      : "border-[#d8d5cf] bg-white text-[#121212] hover:border-[#121212]"
                  }`}
                >
                  <span
                    className={`ambros-display block text-[13.5px] sm:text-[14px] font-bold uppercase tracking-[0.12em] tabular-nums ${
                      isSelected ? "text-[#e22526]" : "text-[#121212]"
                    }`}
                  >
                    {milestone.year_label}
                  </span>
                  <span
                    className={`block text-[11.5px] sm:text-[12px] font-medium ${
                      isSelected ? "text-[#d8d5cf]" : "text-[#5f5c57]"
                    }`}
                  >
                    {shortenStopLabel(milestone.stop_location)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Dark Stage Card: Guam Village Map + Grounded Delivery Road Band */}
          <div
            data-testid={prefersReduced ? "heritage-static-track" : "heritage-road-stage"}
            className="order-1 lg:order-2 min-w-0 overflow-hidden rounded-[2px] border border-[#121212] bg-[#121212] p-4 sm:p-6 text-white lg:sticky lg:top-24"
          >
            <GuamVillageRouteMap
              milestones={milestones}
              activeMilestone={activeMilestone}
              onSelectMilestone={(idx) => selectIndex(idx, { scrollTab: true })}
              prefersReduced={prefersReduced}
            />

            {/* Grounded Road Band: full-width asphalt roadbed so truck never hangs off start/end */}
            <div aria-hidden="true" className="ambros-road-band mt-5 border-t border-white/10 pt-4">
              {/* Moving Delivery Truck Lane inset by half the truck width (--ambros-truck-lane) */}
              <div style={{ marginInline: "var(--ambros-truck-lane)" }}>
                <div className="relative h-[46px] sm:h-[64px] w-full">
                  <div
                    data-testid="heritage-truck-track"
                    className="pointer-events-none absolute inset-y-0 left-0 w-full"
                    style={{
                      transform: `translateX(${progressPercent}%)`,
                      transition: prefersReduced
                        ? "none"
                        : "transform 480ms cubic-bezier(0.65, 0, 0.35, 1)",
                    }}
                  >
                    <div className="-ml-[60px] w-[120px] sm:-ml-[84px] sm:w-[168px]">
                      <AmbrosDeliveryTruckSvg
                        className="block h-[48px] w-[120px] sm:h-[67px] sm:w-[168px]"
                        wheelRotationDeg={wheelRotationDeg}
                        prefersReduced={prefersReduced}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Full-width Asphalt Road Surface directly flush beneath tire bottoms */}
              <div className="relative -mt-[2px] h-3 w-full rounded-[2px] bg-[#2a2927]">
                <div
                  className="absolute inset-y-0 left-0 rounded-l-[2px] bg-[#e22526]/40"
                  style={{
                    width: `calc(var(--ambros-truck-lane) + (100% - 2 * var(--ambros-truck-lane)) * ${progressPercent / 100})`,
                    transition: prefersReduced
                      ? "none"
                      : "width 480ms cubic-bezier(0.65, 0, 0.35, 1)",
                  }}
                />
                <div className="absolute inset-x-0 top-1/2 -mt-px border-t border-dashed border-[#f6f5f2]/40" />
              </div>

              {/* Exact percentage-positioned milestone ticks aligned with truck centers */}
              <div style={{ marginInline: "var(--ambros-truck-lane)" }}>
                <div className="relative mt-2 h-2.5 w-full">
                  {milestones.map((milestone, idx) => {
                    const pct = milestones.length > 1 ? (idx / (milestones.length - 1)) * 100 : 0;
                    const isActive = idx === safeIndex;
                    const isPassed = idx <= safeIndex;
                    return (
                      <span
                        key={milestone.era_slug}
                        className={`absolute top-0 -translate-x-1/2 block rounded-[1px] ${
                          isActive
                            ? "h-2.5 w-[3px] bg-[#e22526]"
                            : isPassed
                              ? "h-2 w-[2px] bg-white"
                              : "h-2 w-[2px] bg-[#5f5c57]"
                        }`}
                        style={{ left: `${pct}%` }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Single clean 1949 / Today bookends */}
              <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8c8880] ambros-display tabular-nums">
                <span>{milestones[0]?.year_label ?? "1949"}</span>
                <span>Today</span>
              </div>
            </div>
          </div>

          {/* Active Archival Milestone Panel (Reserved min-height prevents layout jump — UI-07) */}
          {activeMilestone && (
            <article
              role="tabpanel"
              id={`heritage-panel-${activeMilestone.era_slug}`}
              aria-labelledby={`heritage-tab-${activeMilestone.era_slug}`}
              data-testid="heritage-active-card"
              className="order-3 min-w-0 flex min-h-[360px] lg:min-h-[420px] flex-col overflow-hidden rounded-[2px] border border-[#e4e2dd] bg-white"
            >
              {milestoneVisual ? (
                <div className="border-b border-[#e4e2dd]">{milestoneVisual}</div>
              ) : null}

              <div className="flex flex-1 flex-col justify-between gap-5 p-5 sm:p-7">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57] ambros-display">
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

                  <CardHeadingTag className="ambros-display text-[clamp(1.55rem,2.6vw,2.1rem)] font-bold uppercase leading-[1.0] text-[#121212]">
                    {activeMilestone.title}
                  </CardHeadingTag>

                  <p className="text-[15.5px] leading-[1.6] text-[#45433f]">
                    {activeMilestone.body}
                  </p>
                </div>

                {/* Clean right-aligned step controls inside panel footer (44x44px touch targets) */}
                <div className="flex items-center justify-between border-t border-[#e4e2dd] pt-4">
                  <span className="ambros-display text-[13px] font-semibold uppercase tracking-[0.12em] tabular-nums text-[#5f5c57]">
                    Stop{" "}
                    <strong className="text-[#121212]">
                      {String(safeIndex + 1).padStart(2, "0")}
                    </strong>{" "}
                    / {String(milestones.length).padStart(2, "0")}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => selectIndex(safeIndex - 1, { scrollTab: true })}
                      disabled={milestones.length <= 1 || safeIndex === 0}
                      aria-label="Previous milestone"
                      className="ambros-press inline-flex h-11 w-11 items-center justify-center rounded-[2px] border border-[#121212]/25 bg-white text-[#121212] hover:border-[#121212] disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => selectIndex(safeIndex + 1, { scrollTab: true })}
                      disabled={milestones.length <= 1 || safeIndex >= milestones.length - 1}
                      aria-label="Next milestone"
                      className="ambros-press inline-flex h-11 w-11 items-center justify-center rounded-[2px] border border-[#121212] bg-[#121212] text-white disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </article>
          )}
        </div>
      )}
    </div>
  );
}
