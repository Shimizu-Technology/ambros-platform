import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { RefreshCw } from "lucide-react";
import { AMBROS_PALETTE } from "@ambros/ui-tokens";
import {
  fetchPublicHistoryMilestones,
  type PublicHistoryMilestone,
} from "../lib/historyMilestones";
import {
  COMPANY_KEYS,
  COMPANY_NAMES,
  companyForMilestone,
  crestMapFromBranches,
  liveryFor,
  type CompanyCrestMap,
  type CompanyKey,
} from "../lib/companies";
import { useHydrated } from "../lib/hydration";
import { fetchPublicBranches } from "../lib/oceania";
import { inferMediaFraming } from "./ArchivalMediaFrame";
import { AmbrosCrestMark } from "./BrandMarks";
import { HeritageJourneyMap } from "./OceaniaJourneyMap";

interface HeritageRoadTimelineProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialMilestones?: PublicHistoryMilestone[];
  onMilestonesLoaded?: (milestones: PublicHistoryMilestone[]) => void;
  reducedMotionOverride?: boolean;
  compact?: boolean;
  headingLevel?: "h2" | "h3";
  eyebrow?: string;
  heading?: string;
  lede?: string;
  /**
   * Company crests from `/api/v1/public/branches` (open-page rule on the server). When
   * omitted, the road fetches the branches itself. Null means the request is pending.
   */
  crestMedia?: CompanyCrestMap | null;
}

function detectReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function shortenStopLabel(stopLocation: string): string {
  return stopLocation
    .replace("Harmon, Guam & Pago Pago, AS", "Harmon · Am. Samoa")
    .replace("Ypao Road, Tamuning", "Tamuning")
    .replace("Malakal, Koror, Palau", "Palau")
    .replace("Guam Schools & Villages", "Guam schools")
    .replace("All Four Island Hubs", "Four companies")
    .replace(", Guam", "");
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const CREST_FADE_MS = 240;
const ROAD_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";

/**
 * Custom illustrated Ambros Inc. cab-over-engine (COE) commercial box truck SVG.
 * Crisp white cargo box, Ambros Crimson livery stripe + slingstone emblem, matte-black chassis,
 * and rotating 5-lug wheels synced with travel distance. ZERO alcohol or tobacco marks.
 */
export function AmbrosDeliveryTruckSvg({
  className = "h-[48px] w-[120px] sm:h-[67px] sm:w-[168px]",
  wheelRotationDeg = 0,
  wheelTransition,
  prefersReduced = false,
  crest = "ambros",
  crestMedia = {},
  badgeReady = true,
}: {
  className?: string;
  wheelRotationDeg?: number;
  wheelTransition?: string;
  prefersReduced?: boolean;
  crest?: CompanyKey;
  crestMedia?: CompanyCrestMap;
  badgeReady?: boolean;
}) {
  // The whole livery follows the company (colours from COMPANY_LIVERY, keyed by branch slug).
  // The small crest badge shows only when that company's crest is served; otherwise the box
  // carries the lettering alone (the Ambros emblem never sits on another company's truck).
  const livery = liveryFor(crest);
  const shownCrest: CompanyKey | null =
    crest === "ambros" ? "ambros" : badgeReady && crestMedia[crest]?.url ? crest : null;
  const crestTransition = prefersReduced ? "none" : `opacity ${CREST_FADE_MS}ms ease-in-out`;
  const paint = (color: string) => ({
    fill: color,
    transition: prefersReduced ? "none" : `fill ${CREST_FADE_MS}ms ease-in-out`,
  });
  const wheelStyle = {
    transform: `rotate(${prefersReduced ? 0 : wheelRotationDeg}deg)`,
    transition: prefersReduced
      ? "none"
      : (wheelTransition ?? "transform 480ms cubic-bezier(0.65, 0, 0.35, 1)"),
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

      {/* Cargo box in the company's body colour */}
      <rect
        x="10"
        y="12"
        width="150"
        height="64"
        rx="3"
        style={paint(livery.box)}
        data-truck-part="box"
      />
      {/* Brushed aluminum top roof rail */}
      <rect x="10" y="12" width="150" height="4" rx="2" fill="#E4E2DD" />

      {/* Speed-chevron livery stripe */}
      <path
        d="M10 54H124L138 40H160V48H142L128 62H10Z"
        style={paint(livery.stripe)}
        data-truck-part="stripe"
      />
      {/* Lower Matte-Black Accent Rule */}
      <path d="M10 65H131L127 69H10Z" fill={AMBROS_PALETTE.black} />

      {/* Rear panel seam & amber roof clearance markers */}
      <line x1="15" y1="17" x2="15" y2="74" stroke="#000000" strokeOpacity="0.12" />
      <rect x="12" y="13" width="4" height="2" rx="0.5" fill="#F5A524" />
      <rect x="154" y="13" width="4" height="2" rx="0.5" fill="#F5A524" />

      {/* Company crest on the side panel (strictly company livery, zero beverage marks).
          It follows the road: Ambros on Guam, MarPac in Saipan, Shimbros in Palau, SoPac in
          American Samoa, crossfading halfway through the drive. */}
      <g
        data-truck-crest="ambros"
        style={{ opacity: shownCrest === "ambros" ? 1 : 0, transition: crestTransition }}
      >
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
      </g>
      {COMPANY_KEYS.filter((key) => key !== "ambros").map((key) => {
        const href = crestMedia[key]?.url;
        if (!href) return null;
        return (
          <g
            key={key}
            data-truck-crest={key}
            style={{ opacity: shownCrest === key ? 1 : 0, transition: crestTransition }}
          >
            {/* White roundel so the crest reads on a coloured box. */}
            <circle cx={34} cy={32} r={16} fill="#FFFFFF" />
            <image
              href={href}
              x={21}
              y={19}
              width={26}
              height={26}
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        );
      })}
      {/* Big side lettering: the company name, crossfading with the crest. */}
      {COMPANY_KEYS.map((key) => {
        const keyLivery = liveryFor(key);
        const size = keyLivery.name.length >= 8 ? 15.5 : keyLivery.name.length >= 7 ? 17 : 19;
        return (
          <text
            key={key}
            x="54"
            y="39"
            data-truck-name={key}
            fill={keyLivery.text}
            fontFamily="Oswald, 'Arial Narrow', sans-serif"
            fontWeight="700"
            fontSize={size}
            letterSpacing="1.6"
            style={{ opacity: crest === key ? 1 : 0, transition: crestTransition }}
          >
            {keyLivery.name}
          </text>
        );
      })}

      {/* Under-body frame guard */}
      <rect x="62" y="76" width="96" height="3" fill="#2A2A2A" />

      {/* Aerodynamic Cab Roof Fairing */}
      <path d="M164 26L170 14H200L206 26Z" style={paint(livery.cabDark)} />

      {/* COE cab body in the company colour */}
      <path
        d="M162 26H208Q216 26 219 33L225 56V80H162Z"
        style={paint(livery.cab)}
        data-truck-part="cab"
      />
      <path d="M162 62H225V80H162Z" style={paint(livery.cabDark)} />

      {/* Raked Windshield + Subtle Glass Sheen */}
      <path d="M200 30H210Q213.5 30 215 34L219.5 52H200Z" fill="#1D2B34" />
      <path d="M205 30H209L203 52H199Z" fill="#FFFFFF" fillOpacity="0.14" />

      {/* Side Door Window + Subtle Sheen */}
      <rect x="176" y="31" width="20" height="19" rx="2" fill="#1D2B34" />
      <path d="M182 31H186L180 50H176Z" fill="#FFFFFF" fillOpacity="0.12" />

      {/* Cab Door Seams & Handle */}
      <path d="M172 29V74M198 29V62" stroke="#000000" strokeOpacity="0.22" />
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

/**
 * The stop card's big number: the one staff set (admin: History, "Big number"), with the words
 * under it, or else the year, with the title (which the card then doesn't repeat).
 */
function plateFor(milestone: PublicHistoryMilestone): { big: string; small: string } {
  const big = milestone.big_number?.trim();
  if (big) return { big, small: milestone.big_number_caption?.trim() ?? "" };
  return { big: milestone.year_label, small: milestone.title };
}

function CompanyCrestBadge({
  company,
  crestMedia,
}: {
  company: CompanyKey;
  crestMedia: CompanyCrestMap;
}) {
  const crest = crestMedia[company];
  return (
    <span className="stop-crest" data-testid="stop-company-crest" data-company={company}>
      {company === "ambros" ? (
        <span className="stop-crest-mark">
          <AmbrosCrestMark className="h-full w-full" />
        </span>
      ) : crest?.url ? (
        <span className="stop-crest-mark">
          <img src={crest.url} alt="" decoding="async" />
        </span>
      ) : null}
      <span className="label">{COMPANY_NAMES[company]}</span>
    </span>
  );
}

function RoadScenery() {
  // Hills and palms, repeated at natural size across the road instead of stretched.
  const palms = [
    [60, 1, 56],
    [82, -1, 44],
    [300, 1, 62],
    [520, -1, 48],
    [700, 1, 60],
    [724, -1, 46],
    [940, 1, 54],
    [1160, -1, 64],
    [1180, 1, 48],
    [1400, 1, 58],
    [1560, -1, 50],
  ] as const;
  return (
    <svg
      className="scenery-svg"
      viewBox="0 0 1600 120"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      <path
        className="hill-far"
        d="M0 120V70Q120 40 260 62T520 52T800 66T1080 48T1340 62T1600 54V120Z"
      />
      <path
        className="hill-near"
        d="M0 120V96Q70 82 150 92T320 88T500 96T680 86T860 94T1040 84T1220 94T1400 86T1600 92V120Z"
      />
      {palms.map(([x, dir, h]) => (
        <g key={`${x}-${dir}`} transform={`translate(${x} 120) scale(${dir} 1)`} className="palm">
          <path
            d={`M0 0C2-${(h * 0.4).toFixed(1)} 6-${(h * 0.75).toFixed(1)} 4-${h}`}
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            className="frond"
            d={`M4-${h}c-10-6-22-4-30 4c10-3 20-3 30-4zM4-${h}c8-9 22-10 30-4c-11-1-21 1-30 4zM4-${h}c-4-10-14-15-24-14c9 3 17 8 24 14zM4-${h}c4-10 13-15 24-15c-9 4-17 9-24 15zM4-${h}c-12 1-20 8-22 17c6-7 14-12 22-17z`}
          />
        </g>
      ))}
    </svg>
  );
}

/**
 * Heritage road (ported from mockups-v4 site.js `road()`): stops are spaced wider than the
 * screen so you can watch the truck drive between them, the camera follows the truck, and
 * you move by tapping a stop, the arrows, keyboard arrows/Home/End, or swiping the road.
 * Under reduced motion the truck jumps straight to the chosen stop (static route).
 */
export function HeritageRoadTimeline({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialMilestones,
  onMilestonesLoaded,
  reducedMotionOverride,
  compact = false,
  headingLevel = "h2",
  eyebrow = "The road · 1949 to today",
  heading = "Milestones along the way.",
  lede = "Tap a stop, use the arrows, or swipe the road.",
  crestMedia,
}: HeritageRoadTimelineProps) {
  const hydrated = useHydrated();
  const [fetchedCrests, setFetchedCrests] = useState<CompanyCrestMap | null>(
    skipRemoteFetch ? {} : null,
  );
  useEffect(() => {
    if (crestMedia !== undefined || skipRemoteFetch) return;
    const controller = new AbortController();
    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (!controller.signal.aborted)
        setFetchedCrests(result.status === "ok" ? crestMapFromBranches(result.branches) : {});
    });
    return () => controller.abort();
  }, [apiBaseUrl, crestMedia, skipRemoteFetch]);
  const crests = crestMedia === undefined ? fetchedCrests : crestMedia;
  // Warm every badge independently. A slow image must never hold up the drive.
  const decoded = useRef<CompanyCrestMap>({});
  useLayoutEffect(() => {
    const ready: CompanyCrestMap = {};
    decoded.current = ready;
    if (!crests) return;
    for (const key of COMPANY_KEYS) {
      const asset = crests[key];
      if (!asset?.url) continue;
      const image = new Image();
      image.src = asset.url;
      if (!image.decode) {
        ready[key] = asset;
        continue;
      }
      // An old request can only write to its own map. Failed images use lettering.
      void image.decode().then(
        () => {
          ready[key] = asset;
        },
        () => {},
      );
    }
  }, [crests]);

  const [allMilestones, setMilestones] = useState<PublicHistoryMilestone[]>(() =>
    initialMilestones !== undefined ? initialMilestones : [],
  );
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(() =>
    initialMilestones !== undefined || skipRemoteFetch ? "loaded" : "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [prefersReduced, setPrefersReduced] = useState<boolean>(
    () => reducedMotionOverride ?? (hydrated && detectReducedMotion()),
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onMilestonesLoadedRef = useRef(onMilestonesLoaded);
  onMilestonesLoadedRef.current = onMilestonesLoaded;

  const viewRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const truckRef = useRef<HTMLDivElement | null>(null);
  const trailRef = useRef<HTMLSpanElement | null>(null);
  const farRef = useRef<HTMLDivElement | null>(null);
  const geo = useRef({ xs: [] as number[], W: 0, V: 0, truckW: 0 });
  const motion = useRef({
    truckX: 0,
    cam: 0,
    moveTimer: 0,
    crestTimer: 0,
    // The stop the truck is driving to (or parked at).
    dest: 0,
  });
  const [sceneryCopies, setSceneryCopies] = useState(1);
  const [wheelDeg, setWheelDeg] = useState(0);
  const [wheelTransition, setWheelTransition] = useState("none");
  const [moving, setMoving] = useState(false);
  const [truckCrest, setTruckCrest] = useState<{ company: CompanyKey; badgeUrl?: string }>({
    company: "ambros",
  });
  // The map's camera move takes as long as the truck's drive, so both land together.
  const [mapMoveMs, setMapMoveMs] = useState(0);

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
      motion.current.dest = 0;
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
      motion.current.dest = 0;
      setActiveIndex(0);
    });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [apiBaseUrl, initialMilestones, skipRemoteFetch, reloadCount]);

  // Home already introduces the founding. Show the first later stop for each company
  // in the order published by staff. About keeps the entire route.
  const milestones = useMemo(() => {
    if (!compact) return allMilestones;
    const seen = new Set<CompanyKey>();
    return allMilestones.filter((stop) => {
      const company = companyForMilestone(stop);
      if (stop.year_label === "1949" || seen.has(company)) return false;
      seen.add(company);
      return true;
    });
  }, [allMilestones, compact]);
  const count = milestones.length;
  const safeIndex = count > 0 ? Math.min(activeIndex, count - 1) : 0;
  const activeMilestone = milestones[safeIndex] ?? null;
  const activeCompany = companyForMilestone(activeMilestone);
  const activePlate = activeMilestone ? plateFor(activeMilestone) : null;
  // The public endpoint filters both slots. Prefer the dedicated stop photograph.
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const [loadedPhoto, setLoadedPhoto] = useState<string | null>(null);
  const activePhoto = [activeMilestone?.photo, activeMilestone?.media].find((item) => {
    if (!item?.url || !/^https:\/\//i.test(item.url)) return false;
    if (item.usage_scope !== "open_corporate" && item.usage_scope !== "archival_corporate")
      return false;
    const { presentation } = inferMediaFraming(item.object_key || item.url);
    return presentation === "photo" || presentation === "print";
  });
  const activePhotoUrl = activePhoto?.url !== failedPhoto ? activePhoto?.url : null;
  // Some older entries end with a picture credit in the story itself.
  const body = activeMilestone?.body ?? "";
  const caption = body.match(/(?:^|[.!?\n]\s*)(Pictured\b[^\n]*)/i)?.[1];
  const story = caption ? body.replace(caption, "").trim() : body;
  const activeFacts = (activeMilestone?.facts ?? [])
    .filter((fact): fact is string => typeof fact === "string" && fact.trim().length > 0)
    .slice(0, 3);

  // ----- Road geometry (layout) -----
  const camFor = useCallback((k: number) => {
    const { xs, V, W } = geo.current;
    return clamp((xs[k] ?? 0) - V * 0.4, 0, Math.max(0, W - V));
  }, []);

  const place = useCallback((x: number, camX: number, dur: number) => {
    const truck = truckRef.current;
    const world = worldRef.current;
    const trail = trailRef.current;
    const { truckW, W } = geo.current;
    const tr = dur ? `transform ${dur}ms ${ROAD_EASE}` : "none";
    if (truck) {
      truck.style.transition = tr;
      truck.style.transform = `translate3d(${(x - truckW / 2).toFixed(1)}px,0,0)`;
    }
    if (world) {
      world.style.transition = dur ? `transform ${dur}ms ${ROAD_EASE} 90ms` : "none";
      world.style.transform = `translate3d(${(-camX).toFixed(1)}px,0,0)`;
    }
    if (trail && W > 0) {
      trail.style.transition = tr;
      trail.style.transform = `scaleX(${(Math.max(0, x) / W).toFixed(4)})`;
    }
    motion.current.cam = camX;
  }, []);

  const wheelDegFor = useCallback((x: number) => {
    const wheelPx = (25 / 244) * (geo.current.truckW || 160);
    // Road coordinates preserve the unwrapped wheel angle even on a reversal.
    return ((x - (geo.current.xs[0] ?? 0)) / (Math.PI * wheelPx)) * 360;
  }, []);

  const layout = useCallback(() => {
    const view = viewRef.current;
    const world = worldRef.current;
    const truck = truckRef.current;
    if (!view || !world || !truck || count === 0) return;
    const V = view.clientWidth;
    const truckW = truck.offsetWidth;
    const m = Math.max(truckW * 0.7, 72);
    const gap =
      count <= 1
        ? 0
        : V >= 900
          ? Math.max((V - 2 * m) / (count - 1), Math.min(V * 0.34, 460))
          : Math.max(V * 0.62, 200);
    const W = Math.max(V, 2 * m + gap * (count - 1));
    geo.current = { xs: milestones.map((_, k) => m + gap * k), W, V, truckW };
    world.style.width = `${W}px`;
    setSceneryCopies(Math.max(1, Math.ceil(W / 1600)));
    tabRefs.current.forEach((el, k) => {
      if (el) el.style.left = `${geo.current.xs[k] ?? 0}px`;
    });
  }, [count, milestones]);

  const driveTo = useCallback(
    (k: number, opts: { instant?: boolean } = {}) => {
      // Selecting the stop the truck is already driving to (or parked at) keeps the current
      // move and its arrival timer; restarting it would swap the crest early or leave the
      // truck marked as moving after the map has settled.
      if (k === motion.current.dest && !opts.instant) return;
      motion.current.dest = k;
      const x = geo.current.xs[k] ?? 0;
      const instant = prefersReduced || opts.instant;
      let from = motion.current.truckX;
      const truck = truckRef.current;
      const world = worldRef.current;
      let wheels: NodeListOf<SVGGElement> | undefined;
      if (motion.current.moveTimer && !instant && truck && world) {
        // Freeze the painted position before retargeting. The world is panning
        // too, so measure the truck in road coordinates, not screen coordinates.
        const rect = truck.getBoundingClientRect();
        if (rect.width) from = rect.left - world.getBoundingClientRect().left + rect.width / 2;
        for (const el of [truck, world, trailRef.current]) {
          if (!el) continue;
          el.style.transform = getComputedStyle(el).transform;
          el.style.transition = "none";
        }
        wheels = truck.querySelectorAll<SVGGElement>(".ambros-truck-wheel");
        for (const wheel of wheels) {
          wheel.style.transition = "none";
          wheel.style.transform = `rotate(${wheelDegFor(from)}deg)`;
        }
        // Avoid CSS shortening a reversal. Restore transitions even when React
        // will see the same duration as on the previous leg.
        void truck.offsetWidth;
      }
      const dist = Math.abs(x - from);
      const dur = instant ? 0 : Math.round(clamp(700 + dist * 1.2, 1000, 2600));
      motion.current.truckX = x;
      place(x, camFor(k), dur);
      setMapMoveMs(dur);
      const transition = dur ? `transform ${dur}ms ${ROAD_EASE}` : "none";
      wheels?.forEach((wheel) => {
        wheel.style.transition = transition;
      });
      setWheelTransition(transition);
      setWheelDeg(wheelDegFor(x));
      window.clearTimeout(motion.current.moveTimer);
      window.clearTimeout(motion.current.crestTimer);
      motion.current.moveTimer = 0;
      // ROAD_EASE is symmetric. Center one fade on the whole trip, in either
      // direction. Retargeting cancels a pending fade without undoing a live one.
      const arrivingCompany = companyForMilestone(milestones[k] ?? null);
      const changeCompany = () => {
        // Latch the artwork at fade start. A late decode is available for
        // the next visit, but cannot pop in over the current lettering.
        const badgeUrl = decoded.current[arrivingCompany]?.url ?? undefined;
        setTruckCrest((previous) =>
          previous.company === arrivingCompany ? previous : { company: arrivingCompany, badgeUrl },
        );
      };
      if (dur) {
        setMoving(true);
        motion.current.crestTimer = window.setTimeout(changeCompany, (dur - CREST_FADE_MS) / 2);
        motion.current.moveTimer = window.setTimeout(() => {
          motion.current.moveTimer = 0;
          setMoving(false);
        }, dur);
      } else {
        setMoving(false);
        changeCompany();
      }
    },
    [camFor, place, prefersReduced, wheelDegFor, milestones],
  );

  // Park at the first stop before paint, even if the road starts below the fold.
  // Only a visitor choosing another stop starts a drive.
  useLayoutEffect(() => {
    if (status !== "loaded" || count === 0) return;
    const trip = motion.current;
    const park = () => {
      layout();
      driveTo(Math.min(trip.dest, count - 1), { instant: true });
    };
    const onResize = () => {
      // Mobile browser toolbars change viewport height without moving the stops.
      if (viewRef.current?.clientWidth === geo.current.V) return;
      park();
    };
    park();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(trip.moveTimer);
      window.clearTimeout(trip.crestTimer);
    };
  }, [status, count, layout, driveTo]);

  const selectIndex = (next: number, options: { focusTab?: boolean } = {}) => {
    if (count === 0) return;
    const clamped = Math.max(0, Math.min(count - 1, next));
    // Batch the map destination and this trip’s duration in the same render.
    driveTo(clamped);
    setActiveIndex(clamped);
    if (options.focusTab) {
      tabRefs.current[clamped]?.focus({ preventScroll: true });
    }
  };

  const handleStopKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = safeIndex + 1;
    else if (event.key === "ArrowLeft") next = safeIndex - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next === null) return;
    event.preventDefault();
    selectIndex(next, { focusTab: true });
  };

  // A stop reached by keyboard while off screen pans the camera to it.
  const handleStopFocus = (k: number) => {
    const x = (geo.current.xs[k] ?? 0) - motion.current.cam;
    if (x < 60 || x > geo.current.V - 60) {
      place(motion.current.truckX, camFor(k), prefersReduced ? 0 : 600);
    }
  };

  // Swipe the road sideways to drive to the next or previous stop.
  const swipe = useRef<{ x: number; id: number } | null>(null);

  const HeadingTag = headingLevel;
  const CardHeadingTag = headingLevel === "h3" ? "h4" : "h3";

  return (
    <div
      data-testid="heritage-road-timeline"
      data-timeline-mode={prefersReduced ? "static" : "interactive"}
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker">{eyebrow}</p>
          <HeadingTag id="heritage-road-heading" className="h2">
            {heading}
          </HeadingTag>
          {status === "loaded" && count > 0 ? <p className="lede">{lede}</p> : null}
        </div>
      </div>

      {status === "loading" ? (
        <div className="wrap">
          <div
            data-testid="heritage-loading-state"
            aria-live="polite"
            className="card mt-10 flex min-h-[240px] items-center justify-center p-8 text-center"
          >
            <p className="m-0 text-[16px] text-ink-2">Loading Ambros Inc. heritage timeline…</p>
          </div>
        </div>
      ) : status === "error" ? (
        <div className="wrap">
          <div
            data-testid="heritage-error-state"
            role="alert"
            className="card mt-10 flex min-h-[240px] flex-col items-center justify-center gap-4 p-8 text-center"
          >
            <AmbrosDeliveryTruckSvg className="h-12 w-[120px] opacity-80" prefersReduced />
            <div className="space-y-1.5">
              <p className="h3 m-0">Heritage timeline temporarily unavailable</p>
              <p className="m-0 max-w-[46ch] text-[16px] text-ink-2">
                {errorMessage ??
                  "Unable to load the heritage timeline right now. Please try again in a moment."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReloadCount((prev) => prev + 1)}
              className="btn btn-secondary"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : count === 0 && compact ? null : count === 0 ? (
        <div className="wrap">
          <div
            data-testid="heritage-empty-state"
            className="card mt-10 flex min-h-[240px] flex-col items-center justify-center gap-3 p-8 text-center"
          >
            <AmbrosDeliveryTruckSvg className="h-12 w-[120px] opacity-80" prefersReduced />
            <p className="h3 m-0">Heritage timeline updates in progress</p>
            <p className="m-0 max-w-[44ch] text-[16px] text-ink-2">
              No heritage milestones are published yet. Check back soon to follow Ambros Inc.&apos;s
              route across Guam, Saipan, Palau and American Samoa.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div
            ref={viewRef}
            className={compact ? "road-view road-view--compact" : "road-view"}
            data-testid={prefersReduced ? "heritage-static-track" : "heritage-road-stage"}
            onScroll={(e) => {
              // Focus can scroll an overflow container; the camera owns that position.
              if (e.currentTarget.scrollLeft) e.currentTarget.scrollLeft = 0;
            }}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse") return;
              swipe.current = { x: e.clientX, id: e.pointerId };
            }}
            onPointerUp={(e) => {
              const start = swipe.current;
              swipe.current = null;
              if (!start || start.id !== e.pointerId) return;
              const dx = e.clientX - start.x;
              if (Math.abs(dx) > 44) selectIndex(safeIndex + (dx < 0 ? 1 : -1));
            }}
            onPointerCancel={() => {
              swipe.current = null;
            }}
          >
            <div className="road-world" ref={worldRef}>
              <div className="road-far" ref={farRef} aria-hidden="true">
                {Array.from({ length: sceneryCopies }, (_, i) => (
                  <RoadScenery key={i} />
                ))}
              </div>
              <div className="asphalt" aria-hidden="true">
                <span className="trail" ref={trailRef} />
              </div>
              <div className="stops" role="tablist" aria-label="Heritage timeline stops">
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
                      aria-label={`Drive to ${milestone.year_label}, ${milestone.stop_location}`}
                      onClick={() => selectIndex(idx)}
                      onKeyDown={handleStopKeyDown}
                      onFocus={() => handleStopFocus(idx)}
                      className={`stop${isSelected ? " is-active" : ""}${idx < safeIndex ? " is-passed" : ""}`}
                    >
                      <span className="stop-pin" aria-hidden="true" />
                      <span className="stop-year">{milestone.year_label}</span>
                      <span className="stop-place">
                        {shortenStopLabel(milestone.stop_location)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div
                ref={truckRef}
                className={`truck${moving ? " moving" : ""}`}
                data-testid="heritage-truck-track"
                data-active-index={safeIndex}
                aria-hidden="true"
              >
                <AmbrosDeliveryTruckSvg
                  className="truck-svg"
                  wheelRotationDeg={wheelDeg}
                  wheelTransition={wheelTransition}
                  prefersReduced={prefersReduced}
                  crest={truckCrest.company}
                  crestMedia={crests ?? {}}
                  badgeReady={
                    !!truckCrest.badgeUrl &&
                    truckCrest.badgeUrl === crests?.[truckCrest.company]?.url
                  }
                />
              </div>
            </div>
          </div>

          <div className="wrap">
            <div className="road-ui">
              {compact && activeMilestone && (
                <p
                  className="road-preview"
                  role="tabpanel"
                  id={`heritage-panel-${activeMilestone.era_slug}`}
                  aria-labelledby={`heritage-tab-${activeMilestone.era_slug}`}
                  aria-live="polite"
                >
                  {activeMilestone.title}
                </p>
              )}
              <div className="step-btns">
                <button
                  type="button"
                  className="step"
                  onClick={() => selectIndex(safeIndex - 1)}
                  disabled={safeIndex === 0}
                  aria-label="Previous milestone"
                >
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12.5 4 6.5 10l6 6" />
                  </svg>
                </button>
                <span className="count" aria-live="polite">
                  {String(safeIndex + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}
                </span>
                <button
                  type="button"
                  className="step next"
                  onClick={() => selectIndex(safeIndex + 1)}
                  disabled={safeIndex === count - 1}
                  aria-label="Next milestone"
                >
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7.5 4l6 6-6 6" />
                  </svg>
                </button>
              </div>
            </div>

            {/* One combined panel per stop: the facts on the left, the Guam/Oceania map on the
                right (stacked facts-first on phones). */}
            {!compact && (
              <div className="card stop-panel" data-testid="heritage-stop-panel">
                {activeMilestone && activePlate ? (
                  <article
                    key={activeMilestone.era_slug}
                    className="stop-facts stop-card-in"
                    role="tabpanel"
                    id={`heritage-panel-${activeMilestone.era_slug}`}
                    aria-labelledby={`heritage-tab-${activeMilestone.era_slug}`}
                    data-testid="heritage-active-card"
                    aria-live="polite"
                  >
                    <CompanyCrestBadge company={activeCompany} crestMedia={crests ?? {}} />
                    <div className="card-meta">
                      {activePlate.big !== activeMilestone.year_label ? (
                        <span className="yr">{activeMilestone.year_label}</span>
                      ) : null}
                      <span>{activeMilestone.stop_location}</span>
                    </div>
                    <p className="stop-big">
                      <strong className="plate-big">{activePlate.big}</strong>
                      {activePlate.small && activePlate.small !== activeMilestone.title ? (
                        <span className="plate-small">{activePlate.small}</span>
                      ) : null}
                    </p>
                    <CardHeadingTag className="h3">{activeMilestone.title}</CardHeadingTag>
                    {story && <p className="stop-body">{story}</p>}
                    {activePhotoUrl && activePhoto ? (
                      <figure className="print stop-photo" data-testid="heritage-stop-photo">
                        <div className="print-mat">
                          <div className="archival">
                            <img
                              src={activePhotoUrl}
                              alt={activePhoto.alt_text}
                              onLoad={() => setLoadedPhoto(activePhotoUrl)}
                              onError={() => setFailedPhoto(activePhotoUrl)}
                              loading="lazy"
                              decoding="async"
                            />
                          </div>
                        </div>
                        {caption && loadedPhoto === activePhotoUrl && (
                          <figcaption>{caption}</figcaption>
                        )}
                      </figure>
                    ) : null}
                    {activeFacts.length > 0 ? (
                      <ul
                        className="stop-facts-list"
                        aria-label={`About ${COMPANY_NAMES[activeCompany]}`}
                        data-testid="heritage-stop-facts"
                      >
                        {activeFacts.map((fact) => (
                          <li key={fact}>{fact}</li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                ) : null}
                <div className="stop-map">
                  <HeritageJourneyMap
                    milestones={milestones}
                    activeMilestone={activeMilestone}
                    onSelectMilestone={(idx) => selectIndex(idx)}
                    prefersReduced={prefersReduced}
                    moveMs={mapMoveMs}
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
