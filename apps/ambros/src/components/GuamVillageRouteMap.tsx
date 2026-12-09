import { useId } from "react";
import { AMBROS_PALETTE } from "@ambros/ui-tokens";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { ChipRow } from "./ChipRow";

export type GuamVillageStopKey = "east_hagatna" | "asan" | "tamuning" | "anigua" | "harmon";
export type OceaniaPillKey = "saipan" | "micronesia" | "palau" | "american_samoa";

export interface MilestoneMapTarget {
  guamStops: GuamVillageStopKey[];
  oceaniaPills: OceaniaPillKey[];
  /** Highest chronological Guam HQ index (0..4) reached by this milestone */
  guamProgressIndex: number;
  islandWide?: boolean;
}

/**
 * Public-domain US Census Bureau TIGER/Line 1:500k Guam coastline (STATEFP 66),
 * projected north-up with cos(13.45°) correction.
 */
const GUAM_LOCATOR_PATH =
  "M16.0,126.4L26.7,117.3L39.6,116.6L46.1,118.2L51.8,115.6L53.7,117.9L60.4,115.4L63.1,110.9L68.1,112.6L74.4,108.5L82.1,110.3L95.5,108.5L98.5,103.1L95.9,100.9L97.1,95.8L101.8,93.9L106.2,96.1L110.4,94.8L114.2,89.9L112.7,78.9L122.9,60.8L128.3,55.8L130.8,47.2L130.9,31.2L142.3,15.1L147.4,15.8L153.0,19.5L163.8,32.4L168.2,41.4L193.9,45.2L189.7,57.6L185.3,61.5L185.2,69.8L178.1,86.3L159.8,94.9L159.9,99.2L157.1,102.4L148.8,105.8L138.2,118.1L130.4,122.8L128.7,126.3L118.9,131.7L115.6,137.4L109.2,137.0L103.2,140.6L105.7,144.8L103.0,146.6L101.5,152.6L96.6,156.0L99.0,159.2L95.9,170.4L96.9,204.9L92.2,214.6L89.6,215.3L90.1,217.4L87.7,219.4L84.0,217.8L85.4,221.0L78.8,223.4L81.2,225.5L72.7,234.6L69.1,232.6L62.3,235.3L53.3,232.7L52.1,229.7L47.2,230.8L45.1,226.4L39.1,221.7L39.3,214.4L36.8,210.1L39.5,206.8L37.3,206.5L34.5,199.1L36.7,197.4L33.8,195.9L33.9,190.8L30.7,186.6L25.5,183.8L29.2,180.0L33.8,164.0L39.8,151.7L37.2,145.5L27.5,140.9L26.8,136.4L19.3,131.9L16.0,126.4Z";

const COCOS_LOCATOR_PATH =
  "M30.4,240.7L31.6,240.0L35.1,238.1L36.5,237.4L37.3,237.6L37.3,238.4L37.3,238.6L34.3,240.1L31.1,241.8L30.3,241.5L30.4,240.7Z";

const GUAM_CORRIDOR_PATH =
  "M-140.2,163.2L-124.9,144.8L-103.7,131.7L-61.8,131.8L-59.5,129.7L-37.1,134.9L-17.5,126.0L-15.8,131.3L-11.1,133.9L6.2,125.9L11.8,125.3L18.8,119.6L19.4,110.8L20.9,110.0L26.2,114.4L38.0,115.8L51.7,107.1L58.7,105.5L59.9,101.9L63.4,106.1L76.8,105.2L86.0,108.0L98.6,107.8L102.7,101.8L104.5,102.0L105.5,107.8L122.0,106.0L132.0,101.6L139.6,91.1L142.4,83.4L141.3,77.3L133.2,75.6L131.6,67.2L137.4,58.3L142.5,54.3L153.6,51.8L156.9,51.7L168.7,59.3L182.9,54.9L188.4,50.0L195.9,38.0L198.5,30.5L197.7,27.9L193.6,27.4L192.9,25.4L194.3,20.4L190.9,0.4L202.8,-14.5L206.8,-22.4L208.7,-34.7L218.1,-41.2L226.3,-57.2L226.0,-61.6L232.5,-69.5L238.8,-74.4L242.3,-74.5L244.4,-78.8L242.9,-85.4L249.3,-95.1L252.9,-108.2L251.5,-131.4L253.1,-163.1L270.9,-186.5L280.1,-207.7L292.4,-218.2L302.0,-218.4L309.9,-215.7L328.9,-203.0L349.0,-176.3L366.0,-159.1L375.0,-141.4L377.0,-131.3L381.2,-128.2L417.9,-118.7L423.4,-121.7L433.7,-118.7L459.0,-120.2L464.2,-119.4L469.1,-115.0L468.9,-111.2L460.2,-95.3L457.8,-79.5L454.8,-72.6L451.1,-67.2L439.6,-59.3L436.1,-46.0L439.3,-30.7L425.2,-5.3L425.0,3.8L415.1,25.8L409.3,30.5L394.6,36.5L369.9,43.8L361.8,49.5L359.8,53.7L352.3,55.0L351.1,58.3L352.6,69.8L343.2,80.9L337.8,83.8L325.4,85.7L314.6,92.4L312.8,98.7L304.2,104.7L293.2,119.3L278.2,134.6L269.9,135.4L251.5,150.8L245.9,162.6L235.8,169.0L233.8,172.5L219.7,174.5L212.3,181.2L205.2,190.5L200.8,200.8L196.4,202.7L178.8,199.6L161.7,206.8L158.2,211.6L160.5,221.0L165.9,223.0L166.9,226.0L164.0,229.7L157.6,232.4L152.9,242.9L154.6,248.3L152.6,252.9L145.3,259.4L138.0,260.2L135.9,264.5L143.8,271.9L143.9,275.4L137.8,294.4L137.6,304.5L133.9,309.3L133.4,313.8L136.2,321.2L137.6,356.2L135.3,365.9L137.9,397.8L135.5,408.6L136.9,431.9L131.5,444.3L123.2,454.3L120.7,465.2L117.6,468.4L111.7,467.8L113.4,474.8L105.1,481.8L97.0,475.2L92.8,476.4L92.5,479.9L97.5,487.1L84.5,493.5L74.8,495.5L75.8,497.7L82.6,499.4L82.9,502.7L75.3,505.7L66.6,522.9L56.2,529.5L54.0,533.6L48.8,534.5L41.5,527.0L34.3,531.7L18.3,536.0L5.1,533.2L-5.7,527.5L-12.5,527.2L-15.4,524.1L-16.7,517.1L-24.6,521.0L-33.6,520.6L-39.0,514.4L-40.7,505.7L-56.5,496.4L-61.4,489.5L-58.2,482.7L-58.3,477.1L-61.1,472.6L-60.4,464.5L-66.1,461.0L-69.2,449.8L-59.5,441.0L-59.9,438.6L-67.4,437.4L-70.5,432.1L-67.8,426.7L-68.5,424.1L-73.9,422.5L-77.1,412.1L-76.0,410.3L-69.2,408.9L-69.4,406.2L-79.2,401.3L-82.3,395.5L-78.6,386.8L-79.1,383.7L-83.5,383.2L-84.3,377.9L-90.1,369.2L-92.7,366.9L-102.9,364.8L-107.8,361.5L-107.8,359.6L-101.9,356.9L-95.2,346.6L-78.5,301.9L-79.3,292.0L-72.2,277.1L-65.8,271.4L-58.6,249.6L-59.8,245.0L-62.6,243.2L-62.4,236.3L-67.6,228.5L-72.6,224.6L-85.0,223.2L-86.7,218.7L-96.7,216.6L-101.1,212.7L-100.0,208.9L-103.4,197.4L-113.5,187.9L-129.1,181.8L-135.4,174.9L-140.2,163.2Z";

interface VillageStopMeta {
  key: GuamVillageStopKey;
  label: string;
  pillWidth: number;
  loc: { x: number; y: number };
  cor: { x: number; y: number };
  pill: { x: number; y: number; align: "start" | "middle" };
}

/** Chronological order of Ambros's five homes across Guam */
export const GUAM_VILLAGE_STOPS: readonly VillageStopMeta[] = [
  {
    key: "east_hagatna",
    label: "EAST HAGÅTÑA · 1949",
    pillWidth: 112,
    loc: { x: 90.1, y: 110.7 },
    cor: { x: 113.4, y: 109.1 },
    pill: { x: 106, y: 70, align: "middle" },
  },
  {
    key: "asan",
    label: "ASAN · 1950",
    pillWidth: 74,
    loc: { x: 68.0, y: 113.6 },
    cor: { x: 37.8, y: 119.3 },
    pill: { x: 14, y: 80, align: "start" },
  },
  {
    key: "tamuning",
    label: "YPAO RD · 1962",
    pillWidth: 88,
    loc: { x: 106.1, y: 99.1 },
    cor: { x: 168.2, y: 69.4 },
    pill: { x: 114, y: 34, align: "middle" },
  },
  {
    key: "anigua",
    label: "ANIGUA · 1984",
    pillWidth: 84,
    loc: { x: 81.9, y: 112.0 },
    cor: { x: 85.5, y: 113.8 },
    pill: { x: 68, y: 74, align: "middle" },
  },
  {
    key: "harmon",
    label: "HARMON HQ · 2014",
    pillWidth: 104,
    loc: { x: 116.0, y: 91.5 },
    cor: { x: 202.4, y: 43.5 },
    pill: { x: 134, y: 20, align: "middle" },
  },
] as const;

const OCEANIA_PILLS: readonly {
  key: OceaniaPillKey;
  arrow: string;
  label: string;
  year: string;
}[] = [
  { key: "saipan", arrow: "↑", label: "Saipan", year: "1974" },
  { key: "micronesia", arrow: "→", label: "FSM / RMI", year: "1977–83" },
  { key: "palau", arrow: "↙", label: "Palau", year: "1990" },
  { key: "american_samoa", arrow: "↘", label: "Am. Samoa", year: "2014" },
] as const;

/** Builds a clean sea-arc quadratic Bezier hop between two consecutive Guam stops */
function buildSeaArcPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  hopIndex: number,
): string {
  const midX = (from.x + to.x) / 2;
  // Pull control point gently seaward (north-west) with distinct arc lift per hop so lines never collide
  const arcLift = hopIndex === 0 ? 16 : hopIndex === 1 ? 26 : hopIndex === 2 ? 12 : 20;
  const ctrlX = midX - (hopIndex % 2 === 0 ? 6 : 12);
  const ctrlY = Math.min(from.y, to.y) - arcLift;
  return `M${from.x},${from.y} Q${ctrlX.toFixed(1)},${ctrlY.toFixed(1)} ${to.x},${to.y}`;
}

export function resolveMilestoneMapTarget(
  milestone: PublicHistoryMilestone | null,
): MilestoneMapTarget {
  if (!milestone) {
    return { guamStops: ["east_hagatna"], oceaniaPills: [], guamProgressIndex: 0 };
  }

  const key =
    `${milestone.era_slug} ${milestone.year_label} ${milestone.stop_location}`.toLowerCase();

  if (key.includes("1949") || key.includes("east hag") || key.includes("east agana")) {
    return { guamStops: ["east_hagatna"], oceaniaPills: [], guamProgressIndex: 0 };
  }
  if (key.includes("1950") || key.includes("asan")) {
    return { guamStops: ["asan"], oceaniaPills: [], guamProgressIndex: 1 };
  }
  if (
    key.includes("1962") ||
    key.includes("1965") ||
    key.includes("ypao") ||
    key.includes("tamuning") ||
    key.includes("1973")
  ) {
    return { guamStops: ["tamuning"], oceaniaPills: [], guamProgressIndex: 2 };
  }
  if (
    key.includes("1974") ||
    key.includes("saipan") ||
    key.includes("marpac") ||
    key.includes("cnmi") ||
    key.includes("tinian") ||
    key.includes("rota")
  ) {
    return { guamStops: [], oceaniaPills: ["saipan"], guamProgressIndex: 2 };
  }
  if (
    key.includes("1977") ||
    key.includes("1982") ||
    key.includes("1983") ||
    key.includes("yap") ||
    key.includes("pohnpei") ||
    key.includes("chuuk") ||
    key.includes("kosrae") ||
    key.includes("majuro") ||
    key.includes("ebeye") ||
    key.includes("marshall") ||
    key.includes("fsm") ||
    key.includes("rmi") ||
    key.includes("micronesia")
  ) {
    return { guamStops: ["tamuning"], oceaniaPills: ["micronesia"], guamProgressIndex: 2 };
  }
  if (
    key.includes("1984") ||
    key.includes("1986") ||
    key.includes("1998") ||
    key.includes("anigua")
  ) {
    return { guamStops: ["anigua"], oceaniaPills: [], guamProgressIndex: 3 };
  }
  if (
    key.includes("1990") ||
    key.includes("palau") ||
    key.includes("koror") ||
    key.includes("malakal") ||
    key.includes("shimbros")
  ) {
    return { guamStops: [], oceaniaPills: ["palau"], guamProgressIndex: 3 };
  }
  if (key.includes("2007") || key.includes("irecycle")) {
    return { guamStops: ["anigua"], oceaniaPills: [], guamProgressIndex: 3, islandWide: true };
  }
  if (
    key.includes("2014") ||
    key.includes("harmon") ||
    key.includes("sopac") ||
    key.includes("samoa") ||
    key.includes("pago") ||
    key.includes("tafuna")
  ) {
    const hasHarmon = key.includes("harmon") || key.includes("2014");
    const hasSamoa =
      key.includes("2014") ||
      key.includes("sopac") ||
      key.includes("samoa") ||
      key.includes("pago") ||
      key.includes("tafuna");
    return {
      guamStops: hasHarmon ? ["harmon"] : [],
      oceaniaPills: hasSamoa ? ["american_samoa"] : [],
      guamProgressIndex: 4,
    };
  }
  if (
    key.includes("2023") ||
    key.includes("2024") ||
    key.includes("mawar") ||
    key.includes("75th") ||
    key.includes("all four")
  ) {
    return {
      guamStops: ["harmon"],
      oceaniaPills: ["saipan", "micronesia", "palau", "american_samoa"],
      guamProgressIndex: 4,
      islandWide: true,
    };
  }

  return { guamStops: [], oceaniaPills: [], guamProgressIndex: -1 };
}

function findMilestoneIndexForVillage(
  milestones: PublicHistoryMilestone[],
  stopKey: GuamVillageStopKey,
): number {
  return milestones.findIndex((m) => resolveMilestoneMapTarget(m).guamStops.includes(stopKey));
}

function findMilestoneIndexForOceania(
  milestones: PublicHistoryMilestone[],
  pillKey: OceaniaPillKey,
): number {
  return milestones.findIndex((m) => resolveMilestoneMapTarget(m).oceaniaPills.includes(pillKey));
}

interface GuamVillageRouteMapProps {
  milestones: PublicHistoryMilestone[];
  activeMilestone: PublicHistoryMilestone | null;
  onSelectMilestone: (index: number) => void;
  prefersReduced: boolean;
  /** The journey map renders the pills once, below both map layers. */
  showOceaniaPills?: boolean;
}

export function GuamVillageRouteMap({
  milestones,
  activeMilestone,
  onSelectMilestone,
  prefersReduced,
  showOceaniaPills = true,
}: GuamVillageRouteMapProps) {
  const clipId = useId();
  const target = resolveMilestoneMapTarget(activeMilestone);
  const activeGuamKey = target.guamStops[0] ?? null;
  const activeStopMeta = activeGuamKey
    ? (GUAM_VILLAGE_STOPS.find((stop) => stop.key === activeGuamKey) ?? null)
    : null;

  // Individual curved sea-arc hops up to current Guam HQ era (eliminates straight X-crossing)
  const completedHops = GUAM_VILLAGE_STOPS.slice(0, Math.max(0, target.guamProgressIndex)).map(
    (fromStop, i) => {
      const toStop = GUAM_VILLAGE_STOPS[i + 1]!;
      return {
        key: `${fromStop.key}-${toStop.key}`,
        d: buildSeaArcPath(fromStop.cor, toStop.cor, i),
        isLatest: i === target.guamProgressIndex - 1,
      };
    },
  );

  return (
    <div
      data-testid="guam-village-route-map"
      data-active-guam-stop={activeGuamKey ?? "none"}
      data-active-oceania={target.oceaniaPills.join(",") || "none"}
      data-guam-progress-index={target.guamProgressIndex}
      className="space-y-3"
    >
      {/* Header metadata bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-kraft-ink ambros-display">
        <span>Guam villages &amp; island route</span>
        <span className="text-ink tabular-nums">
          {activeMilestone
            ? `${activeMilestone.year_label} · ${activeMilestone.stop_location}`
            : "1949 → Today"}
        </span>
      </div>

      {/* Two-panel cartographic stage: Guam whole-island locator + edge-to-edge Asan–Harmon
          corridor. The panels sit straight on the stop panel's map section, split by one hairline,
          with no frame of their own (shape rule: no boxes inside the card). */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-stretch">
        {/* Left: Whole-island Guam locator silhouette */}
        <div className="relative flex items-center justify-center p-3">
          <span className="ambros-display pointer-events-none absolute top-2.5 left-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-kraft-ink">
            Guam · 13°28&prime;N
          </span>
          <span className="ambros-display pointer-events-none absolute top-2.5 right-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-kraft-ink">
            N ↑
          </span>

          <svg
            viewBox="0 0 210 250"
            className="h-[168px] sm:h-[205px] w-auto max-w-full"
            role="img"
            aria-label="Map of Guam showing the central coastal corridor from Asan to Harmon"
          >
            <line x1="0" y1="125" x2="210" y2="125" stroke="#1C1916" strokeOpacity="0.06" />
            <line x1="105" y1="0" x2="105" y2="250" stroke="#1C1916" strokeOpacity="0.06" />

            {/* Guam main island & Cocos Island (US Census 500k) */}
            <path
              d={GUAM_LOCATOR_PATH}
              fill={target.islandWide ? "#F3D9D5" : "#E2D7C6"}
              stroke={target.islandWide ? AMBROS_PALETTE.crimson : "#B5A182"}
              strokeWidth={target.islandWide ? "1.6" : "1.2"}
              strokeLinejoin="round"
            />
            <path d={COCOS_LOCATOR_PATH} fill="#E2D7C6" stroke="#B5A182" strokeWidth="1" />

            {/* Crimson corridor outline box marking the magnified inset */}
            <rect
              x="59.1"
              y="81.0"
              width="66.1"
              height="39.9"
              rx="1.5"
              fill={AMBROS_PALETTE.crimson}
              fillOpacity="0.1"
              stroke={AMBROS_PALETTE.crimson}
              strokeWidth="1.2"
              strokeDasharray="3 2"
            />

            {/* Tiny locator dots inside Guam */}
            {GUAM_VILLAGE_STOPS.map((stop, idx) => {
              const isActive = stop.key === activeGuamKey;
              const isPassed = idx <= target.guamProgressIndex;
              return (
                <circle
                  key={stop.key}
                  cx={stop.loc.x}
                  cy={stop.loc.y}
                  r={isActive ? 3.5 : 1.9}
                  fill={isActive ? AMBROS_PALETTE.crimson : isPassed ? "#1C1916" : "#A9875A"}
                />
              );
            })}
          </svg>
        </div>

        {/* Right: Edge-to-edge magnified Asan–Harmon coastal corridor (no box-in-box letterboxing) */}
        <div className="relative flex flex-col overflow-hidden border-t border-line pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
          <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
            <span className="ambros-display text-[10px] font-semibold uppercase tracking-[0.16em] text-kraft-ink">
              Asan → Harmon Corridor<span className="hidden sm:inline"> (Zoomed)</span>
            </span>
            <span className="ambros-display shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-2">
              5 Guam Homes
            </span>
          </div>

          <svg
            viewBox="0 0 240 156"
            className="block w-full h-auto flex-1"
            role="img"
            aria-label="Zoomed coastal map of Guam showing Ambros's five village homes from East Hagåtña in 1949 to Harmon today"
          >
            <defs>
              <clipPath id={clipId}>
                <rect x="0" y="0" width="240" height="156" />
              </clipPath>
            </defs>

            <g clipPath={`url(#${clipId})`}>
              {/* Seamless ocean matching card background */}
              <rect x="0" y="0" width="240" height="156" fill="#F4EFE6" />

              {/* Subtle ocean latitude/longitude ticks */}
              <line x1="0" y1="52" x2="240" y2="52" stroke="#1C1916" strokeOpacity="0.06" />
              <line x1="0" y1="104" x2="240" y2="104" stroke="#1C1916" strokeOpacity="0.06" />
              <line x1="80" y1="0" x2="80" y2="156" stroke="#1C1916" strokeOpacity="0.06" />
              <line x1="160" y1="0" x2="160" y2="156" stroke="#1C1916" strokeOpacity="0.06" />

              {/* Sea label positioned cleanly clear of all active village callout pills */}
              <text
                x="12"
                y="56"
                fill="#A9875A"
                fontFamily="Oswald, 'Arial Narrow', sans-serif"
                fontSize="8.5"
                fontWeight="500"
                letterSpacing="2"
              >
                PHILIPPINE SEA
              </text>

              {/* Guam land mass (US Census 500k) */}
              <path
                d={GUAM_CORRIDOR_PATH}
                fill="#E2D7C6"
                stroke="#B5A182"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />

              {/* Curved individual sea-arc hops (no X-crossing; active hop bright crimson, prior hops muted) */}
              {completedHops.map((hop) => (
                <path
                  key={hop.key}
                  d={hop.d}
                  fill="none"
                  stroke={AMBROS_PALETTE.crimson}
                  strokeOpacity={hop.isLatest ? 1 : 0.4}
                  strokeWidth={hop.isLatest ? 2.2 : 1.5}
                  strokeLinecap="round"
                  style={{
                    transition: prefersReduced ? "none" : "stroke-opacity 240ms ease",
                  }}
                />
              ))}

              {/* Decorative Guam Village Stop Pins (tablist provides full keyboard navigation) */}
              {GUAM_VILLAGE_STOPS.map((stop, idx) => {
                const isActive = stop.key === activeGuamKey;
                const isPassed = idx <= target.guamProgressIndex;
                const targetIndex = findMilestoneIndexForVillage(milestones, stop.key);

                return (
                  <g
                    key={stop.key}
                    aria-hidden="true"
                    onClick={() => {
                      if (targetIndex >= 0) onSelectMilestone(targetIndex);
                    }}
                    className={targetIndex >= 0 ? "cursor-pointer" : undefined}
                  >
                    {isActive && (
                      <circle
                        cx={stop.cor.x}
                        cy={stop.cor.y}
                        r="10"
                        fill={AMBROS_PALETTE.crimson}
                        fillOpacity="0.28"
                      />
                    )}
                    <circle
                      cx={stop.cor.x}
                      cy={stop.cor.y}
                      r={isActive ? 5 : isPassed ? 3.6 : 3.2}
                      fill={isActive ? AMBROS_PALETTE.crimson : isPassed ? "#1C1916" : "#FBF8F2"}
                      stroke={isActive ? "#FBF8F2" : isPassed ? "#1C1916" : "#7A5F3A"}
                      strokeWidth={isActive ? "1.6" : "1.4"}
                    />
                  </g>
                );
              })}

              {/* Single crisp active village callout pill in ocean with exact pre-measured width */}
              {activeStopMeta && (
                <g aria-hidden="true">
                  <line
                    x1={activeStopMeta.cor.x}
                    y1={activeStopMeta.cor.y - 6}
                    x2={
                      activeStopMeta.pill.align === "start"
                        ? activeStopMeta.pill.x + activeStopMeta.pillWidth / 2
                        : activeStopMeta.pill.x
                    }
                    y2={activeStopMeta.pill.y + 8}
                    stroke="#1C1916"
                    strokeOpacity="0.55"
                    strokeWidth="1"
                  />
                  <rect
                    x={
                      activeStopMeta.pill.align === "start"
                        ? activeStopMeta.pill.x
                        : activeStopMeta.pill.x - activeStopMeta.pillWidth / 2
                    }
                    y={activeStopMeta.pill.y - 9}
                    width={activeStopMeta.pillWidth}
                    height="18"
                    rx="2"
                    fill="#1C1916"
                  />
                  <text
                    x={
                      activeStopMeta.pill.align === "start"
                        ? activeStopMeta.pill.x + activeStopMeta.pillWidth / 2
                        : activeStopMeta.pill.x
                    }
                    y={activeStopMeta.pill.y + 3.5}
                    textAnchor="middle"
                    fill="#FBF8F2"
                    fontFamily="Oswald, 'Arial Narrow', sans-serif"
                    fontWeight="500"
                    fontSize="9.5"
                    letterSpacing="0.8"
                  >
                    {activeStopMeta.label}
                  </text>
                </g>
              )}
            </g>
          </svg>
        </div>
      </div>

      {showOceaniaPills ? (
        <OceaniaPillRow
          milestones={milestones}
          activeTarget={target}
          onSelectMilestone={onSelectMilestone}
        />
      ) : null}
    </div>
  );
}

/** Directional Oceania island expansion pills (jump to the Saipan, export, Palau or Samoa stop). */
export function OceaniaPillRow({
  milestones,
  activeTarget,
  onSelectMilestone,
}: {
  milestones: PublicHistoryMilestone[];
  activeTarget: MilestoneMapTarget;
  onSelectMilestone: (index: number) => void;
}) {
  return (
    <ChipRow
      label="Jump to an island"
      inset="18px"
      className="mt-3"
      testId="oceania-pills"
      activeKey={activeTarget.oceaniaPills.join(",")}
    >
      {OCEANIA_PILLS.map((pill) => {
        const isActive = activeTarget.oceaniaPills.includes(pill.key);
        const targetIdx = findMilestoneIndexForOceania(milestones, pill.key);
        return (
          <button
            key={pill.key}
            type="button"
            disabled={targetIdx < 0}
            onClick={() => {
              if (targetIdx >= 0) onSelectMilestone(targetIdx);
            }}
            aria-pressed={isActive}
            className={`ambros-display ambros-press flex min-h-11 items-center justify-between gap-3 rounded-[6px] border px-3.5 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.1em] transition-colors duration-150 ${
              isActive
                ? "border-red-ink bg-red-ink text-white"
                : "border-line bg-mat text-ink-2 hover:border-ink hover:text-ink"
            } disabled:cursor-default disabled:opacity-60`}
          >
            <span className="whitespace-nowrap">
              {pill.arrow} {pill.label}
            </span>
            <span
              className={`shrink-0 tabular-nums ${isActive ? "text-white/95" : "text-kraft-ink"}`}
            >
              {pill.year}
            </span>
          </button>
        );
      })}
    </ChipRow>
  );
}
