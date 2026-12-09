import type { PublicHistoryMilestone } from "./historyMilestones";
import { OCEANIA_PROJECTION, type OceaniaLandGroup } from "./oceaniaGeo";
import { resolveMilestoneMapTarget } from "../components/GuamVillageRouteMap";

/**
 * Oceania map journey (p1.14). Guam stops stay on the Guam village map. Each new-company stop
 * (1974 Saipan / MarPac, 1990 Palau / Shimbros, 2014 American Samoa / SoPac) pulls the camera
 * back to the western Pacific, draws one arc from Guam and zooms in on that island with the
 * branch town marked. The 1977–83 export stop fans thin arcs to Yap, Chuuk, Pohnpei, Kosrae
 * and Majuro without zooming in, and "today" settles on the whole region.
 */
export type JourneyKind = "guam" | "saipan" | "export" | "palau" | "samoa" | "today";
export type JourneyView = "guam" | "saipan" | "palau" | "samoa" | "micronesia" | "region";

export function journeyKindFor(milestone: PublicHistoryMilestone | null): JourneyKind {
  const target = resolveMilestoneMapTarget(milestone);
  const pills = target.oceaniaPills;
  if (pills.length >= 3) return "today";
  if (pills.includes("american_samoa")) return "samoa";
  if (pills.includes("palau")) return "palau";
  if (pills.includes("saipan")) return "saipan";
  if (pills.includes("micronesia")) return "export";
  return "guam";
}

export interface WorldPoint {
  x: number;
  y: number;
}

const mercY = (lat: number) =>
  (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const Y_TOP = mercY(OCEANIA_PROJECTION.latTop);

/** Same projection as `OCEANIA_LAND_PATHS`; western longitudes wrap to 180–360°E. */
export function project(lon: number, lat: number): WorldPoint {
  const east = lon < 0 ? lon + 360 : lon;
  return {
    x: (east - OCEANIA_PROJECTION.lon0) * OCEANIA_PROJECTION.unitsPerDegree,
    y: (Y_TOP - mercY(lat)) * OCEANIA_PROJECTION.unitsPerDegree,
  };
}

interface Bounds {
  lon: [number, number];
  lat: [number, number];
}

export const VIEW_BOUNDS: Record<JourneyView, Bounds> = {
  guam: { lon: [144.55, 145.05], lat: [13.18, 13.72] },
  saipan: { lon: [145.42, 145.92], lat: [14.98, 15.34] },
  palau: { lon: [134.02, 134.76], lat: [7.12, 7.8] },
  samoa: { lon: [-170.98, -170.44], lat: [-14.5, -14.18] },
  micronesia: { lon: [135.2, 173.6], lat: [3.2, 16.6] },
  region: { lon: [129.6, 191.6], lat: [-16.4, 17.6] },
};

export type PlaceKey =
  | "guam"
  | "saipan"
  | "gualo_rai"
  | "palau"
  | "malakal"
  | "tutuila"
  | "tafuna"
  | "yap"
  | "chuuk"
  | "pohnpei"
  | "kosrae"
  | "majuro";

export const PLACES: Record<PlaceKey, { lon: number; lat: number }> = {
  guam: { lon: 144.79, lat: 13.45 },
  saipan: { lon: 145.75, lat: 15.19 },
  gualo_rai: { lon: 145.722, lat: 15.205 },
  palau: { lon: 134.55, lat: 7.45 },
  malakal: { lon: 134.453, lat: 7.331 },
  tutuila: { lon: -170.7, lat: -14.3 },
  tafuna: { lon: -170.72, lat: -14.335 },
  yap: { lon: 138.13, lat: 9.52 },
  chuuk: { lon: 151.85, lat: 7.45 },
  pohnpei: { lon: 158.21, lat: 6.88 },
  kosrae: { lon: 162.98, lat: 5.33 },
  majuro: { lon: 171.25, lat: 7.09 },
};

/** Island dots that stay a constant size at any zoom (so they read in the wide views). */
export const DOT_PLACES: PlaceKey[] = [
  "guam",
  "saipan",
  "palau",
  "tutuila",
  "yap",
  "chuuk",
  "pohnpei",
  "kosrae",
  "majuro",
];

export type LabelSide = "left" | "right" | "above" | "below";

export interface JourneyLabel {
  place: PlaceKey;
  text: string;
  sub?: string;
  side: LabelSide;
  tone: "company" | "quiet";
}

export interface JourneySpec {
  view: JourneyView;
  /** Company stops pull back to the region first, draw the arc, then zoom in. */
  viaRegion: boolean;
  arcs: { to: PlaceKey; weight: "main" | "thin" }[];
  labels: JourneyLabel[];
  focus: OceaniaLandGroup[];
  ariaLabel: string;
}

export const JOURNEY: Record<JourneyKind, JourneySpec> = {
  guam: {
    view: "guam",
    viaRegion: false,
    arcs: [],
    labels: [{ place: "guam", text: "Guam", side: "right", tone: "company" }],
    focus: ["guam"],
    ariaLabel: "Map of Guam.",
  },
  saipan: {
    view: "saipan",
    viaRegion: true,
    arcs: [{ to: "saipan", weight: "main" }],
    labels: [
      {
        place: "gualo_rai",
        text: "MarPac",
        sub: "Gualo Rai, Saipan",
        side: "left",
        tone: "company",
      },
    ],
    focus: ["cnmi"],
    ariaLabel:
      "Map of Saipan in the Northern Mariana Islands, north of Guam. MarPac's branch is in Gualo Rai.",
  },
  export: {
    view: "micronesia",
    viaRegion: false,
    arcs: [
      { to: "yap", weight: "thin" },
      { to: "chuuk", weight: "thin" },
      { to: "pohnpei", weight: "thin" },
      { to: "kosrae", weight: "thin" },
      { to: "majuro", weight: "thin" },
    ],
    labels: [
      { place: "guam", text: "Guam", side: "above", tone: "company" },
      { place: "yap", text: "Yap", side: "below", tone: "quiet" },
      { place: "chuuk", text: "Chuuk", side: "below", tone: "quiet" },
      { place: "pohnpei", text: "Pohnpei", side: "above", tone: "quiet" },
      { place: "kosrae", text: "Kosrae", side: "below", tone: "quiet" },
      { place: "majuro", text: "Majuro", side: "above", tone: "quiet" },
    ],
    focus: ["guam", "fsm", "rmi"],
    ariaLabel:
      "Map of Micronesia: export routes from Guam to Yap, Chuuk, Pohnpei, Kosrae and Majuro in the Marshall Islands.",
  },
  palau: {
    view: "palau",
    viaRegion: true,
    arcs: [{ to: "palau", weight: "main" }],
    labels: [
      { place: "malakal", text: "Shimbros", sub: "Malakal, Koror", side: "left", tone: "company" },
    ],
    focus: ["palau"],
    ariaLabel:
      "Map of Palau, southwest of Guam. Shimbros International's branch is in Malakal, Koror.",
  },
  samoa: {
    view: "samoa",
    viaRegion: true,
    arcs: [{ to: "tutuila", weight: "main" }],
    labels: [
      { place: "tafuna", text: "SoPac", sub: "Tafuna, Tutuila", side: "below", tone: "company" },
    ],
    focus: ["american_samoa"],
    ariaLabel:
      "Map of Tutuila, American Samoa, far to the southeast of Guam. SoPac's branch is in Tafuna.",
  },
  today: {
    view: "region",
    viaRegion: false,
    arcs: [
      { to: "saipan", weight: "thin" },
      { to: "palau", weight: "thin" },
      { to: "tutuila", weight: "thin" },
    ],
    labels: [
      { place: "guam", text: "Ambros", sub: "Guam", side: "left", tone: "company" },
      { place: "saipan", text: "MarPac", sub: "Saipan", side: "above", tone: "company" },
      { place: "palau", text: "Shimbros", sub: "Palau", side: "below", tone: "company" },
      { place: "tutuila", text: "SoPac", sub: "American Samoa", side: "left", tone: "company" },
    ],
    focus: ["guam", "cnmi", "palau", "american_samoa"],
    ariaLabel:
      "Map of the western Pacific with all four companies: Ambros on Guam, MarPac on Saipan, Shimbros in Palau and SoPac in American Samoa.",
  },
};

export interface Camera {
  s: number;
  tx: number;
  ty: number;
}

const PAD = 0.06;

export function cameraFor(view: JourneyView, width: number, height: number): Camera {
  const b = VIEW_BOUNDS[view];
  const a = project(b.lon[0], b.lat[1]);
  const c = project(b.lon[1], b.lat[0]);
  const bw = Math.abs(c.x - a.x);
  const bh = Math.abs(c.y - a.y);
  const s = Math.min(width / (bw * (1 + 2 * PAD)), height / (bh * (1 + 2 * PAD)));
  const cx = (a.x + c.x) / 2;
  const cy = (a.y + c.y) / 2;
  return { s, tx: width / 2 - s * cx, ty: height / 2 - s * cy };
}

/** Screen position (stage px) of a world point under a camera. */
export function toScreen(cam: Camera, p: WorldPoint): { left: number; top: number } {
  return { left: cam.tx + cam.s * p.x, top: cam.ty + cam.s * p.y };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Zoom-correct blend: the scale moves on a log curve and the world centre moves linearly. */
export function blendCamera(
  a: Camera,
  b: Camera,
  t: number,
  width: number,
  height: number,
): Camera {
  const ca = { x: (width / 2 - a.tx) / a.s, y: (height / 2 - a.ty) / a.s };
  const cb = { x: (width / 2 - b.tx) / b.s, y: (height / 2 - b.ty) / b.s };
  const s = Math.exp(Math.log(a.s) * (1 - t) + Math.log(b.s) * t);
  const cx = ca.x + (cb.x - ca.x) * t;
  const cy = ca.y + (cb.y - ca.y) * t;
  return { s, tx: width / 2 - s * cx, ty: height / 2 - s * cy };
}

export function cameraTransform(cam: Camera): string {
  const r = (n: number) => Number(n.toFixed(4));
  return `matrix(${r(cam.s)}, 0, 0, ${r(cam.s)}, ${r(cam.tx)}, ${r(cam.ty)})`;
}

/** Reads `matrix(a, b, c, d, e, f)` back into a camera (for a move interrupted mid-flight). */
export function parseCameraTransform(value: string | null | undefined): Camera | null {
  const match = /matrix\(([^)]+)\)/.exec(value ?? "");
  if (!match) return null;
  const parts = match[1]!.split(",").map((part) => Number.parseFloat(part));
  if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n)) || parts[0]! <= 0) return null;
  return { s: parts[0]!, tx: parts[4]!, ty: parts[5]! };
}

export interface CameraLeg {
  to: Camera;
  /** Fraction of the whole move at which this leg ends (0–1). */
  until: number;
}

/**
 * Keyframes for one camera move made of legs (pull back, hold, zoom in). Each leg is sampled
 * on an ease-in-out curve so the move is one continuous glide; only `transform` animates.
 */
export function cameraKeyframes(
  from: Camera,
  legs: CameraLeg[],
  width: number,
  height: number,
  samplesPerLeg = 10,
): Keyframe[] {
  const frames: Keyframe[] = [{ transform: cameraTransform(from), offset: 0 }];
  let start = from;
  let startAt = 0;
  for (const leg of legs) {
    const span = Math.max(0, leg.until - startAt);
    for (let i = 1; i <= samplesPerLeg; i += 1) {
      const t = i / samplesPerLeg;
      const cam = blendCamera(start, leg.to, easeInOut(t), width, height);
      frames.push({
        transform: cameraTransform(cam),
        offset: Math.min(1, startAt + span * t),
      });
    }
    start = leg.to;
    startAt = leg.until;
  }
  const last = frames[frames.length - 1]!;
  if (last.offset !== 1) frames.push({ transform: last.transform, offset: 1 });
  return frames;
}

/**
 * A gentle arc from Guam to a destination (quadratic curve bowed to the left of travel), cut
 * into short segments so it can be "drawn" by fading the segments in one after another.
 */
export function arcSegments(from: WorldPoint, to: WorldPoint, count = 14): string[] {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const bow = 0.2;
  const cx = mx + dy * bow;
  const cy = my - dx * bow;
  const at = (t: number) => ({
    x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * cx + t * t * to.x,
    y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * cy + t * t * to.y,
  });
  const segments: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = at(i / count);
    const b = at((i + 0.62) / count);
    segments.push(`M${a.x.toFixed(1)},${a.y.toFixed(1)}L${b.x.toFixed(1)},${b.y.toFixed(1)}`);
  }
  return segments;
}
