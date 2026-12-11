import { describe, expect, it } from "vitest";
import {
  MAP_STOP_KEYS,
  MAP_STOP_TARGETS,
  type MapStopKey,
  type PublicHistoryMilestone,
} from "./historyMilestones";
import {
  resolveMilestoneMapTarget,
  type MilestoneMapTarget,
} from "../components/GuamVillageRouteMap";
import {
  JOURNEY,
  PLACES,
  VIEW_BOUNDS,
  arcSegments,
  cameraFor,
  cameraKeyframes,
  journeyKindFor,
  parseCameraTransform,
  project,
  toScreen,
  type JourneyKind,
} from "./oceaniaJourney";

function stop(
  era_slug: string,
  year_label: string,
  stop_location: string,
  map_stop: MapStopKey | null,
): PublicHistoryMilestone {
  return {
    id: 1,
    era_slug,
    year_label,
    stop_location,
    title: "Synthetic stop",
    body: "Synthetic body.",
    sort_order: 1,
    media: null,
    map_stop,
  };
}

// The road's stops as the preview API names them (structure only; copy is synthetic), with the map
// place the W3 data migration gives each one (api/spec/migrations/homepage_history_editable_*).
const ROAD: [string, string, string, MapStopKey, JourneyKind][] = [
  ["1949-guam-founding", "1949", "East Hagåtña, Guam", "east_hagatna", "guam"],
  ["1950-asan-growth", "1950", "Asan, Guam", "asan", "guam"],
  ["1962-typhoon-karen", "1962–1965", "Ypao Road, Tamuning", "tamuning", "guam"],
  ["1973-shimizu-family-leadership", "1973", "Tamuning, Guam", "tamuning", "guam"],
  ["1974-marpac-saipan", "1974", "Saipan, CNMI", "saipan", "saipan"],
  ["1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)", "micronesia", "export"],
  ["1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam", "anigua", "guam"],
  ["1990-shimbros-palau", "1990", "Malakal, Koror, Palau", "palau", "palau"],
  ["2007-irecycle-guam", "2007", "Guam Schools & Villages", "guam_island_wide", "guam"],
  [
    "2014-harmon-hq-and-sopac",
    "2014",
    "Harmon, Guam & Pago Pago, AS",
    "harmon_american_samoa",
    "samoa",
  ],
  ["2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs", "all_islands", "today"],
];

// The picture the map drew for each place before W3 (its old slug guess, branch by branch), so a
// stop given its place by the migration looks exactly as it did.
const BEFORE_W3: Record<MapStopKey, MilestoneMapTarget> = {
  east_hagatna: { guamStops: ["east_hagatna"], oceaniaPills: [], guamProgressIndex: 0 },
  asan: { guamStops: ["asan"], oceaniaPills: [], guamProgressIndex: 1 },
  tamuning: { guamStops: ["tamuning"], oceaniaPills: [], guamProgressIndex: 2 },
  saipan: { guamStops: [], oceaniaPills: ["saipan"], guamProgressIndex: 2 },
  micronesia: { guamStops: ["tamuning"], oceaniaPills: ["micronesia"], guamProgressIndex: 2 },
  anigua: { guamStops: ["anigua"], oceaniaPills: [], guamProgressIndex: 3 },
  palau: { guamStops: [], oceaniaPills: ["palau"], guamProgressIndex: 3 },
  guam_island_wide: {
    guamStops: ["anigua"],
    oceaniaPills: [],
    guamProgressIndex: 3,
    islandWide: true,
  },
  harmon: { guamStops: ["harmon"], oceaniaPills: [], guamProgressIndex: 4 },
  american_samoa: { guamStops: [], oceaniaPills: ["american_samoa"], guamProgressIndex: 4 },
  harmon_american_samoa: {
    guamStops: ["harmon"],
    oceaniaPills: ["american_samoa"],
    guamProgressIndex: 4,
  },
  all_islands: {
    guamStops: ["harmon"],
    oceaniaPills: ["saipan", "micronesia", "palau", "american_samoa"],
    guamProgressIndex: 4,
    islandWide: true,
  },
};

describe("Oceania journey", () => {
  it("maps every road stop to its map view from the place staff chose", () => {
    for (const [slug, year, place, mapStop, kind] of ROAD) {
      expect(journeyKindFor(stop(slug, year, place, mapStop)), slug).toBe(kind);
    }
    expect(journeyKindFor(null)).toBe("guam");
  });

  it("draws every map place exactly as before, and never guesses from the slug", () => {
    expect(Object.keys(MAP_STOP_TARGETS).sort()).toEqual([...MAP_STOP_KEYS].sort());
    for (const key of MAP_STOP_KEYS) {
      expect(resolveMilestoneMapTarget(stop("x", "x", "x", key)), key).toEqual(BEFORE_W3[key]);
    }
    expect(
      resolveMilestoneMapTarget(stop("1990-shimbros-palau", "1990", "Koror, Palau", null)),
    ).toEqual({ guamStops: [], oceaniaPills: [], guamProgressIndex: -1 });
  });

  it("handles the antimeridian: American Samoa sits east of Majuro, not wrapped to the far west", () => {
    const samoa = project(PLACES.tutuila.lon, PLACES.tutuila.lat);
    const majuro = project(PLACES.majuro.lon, PLACES.majuro.lat);
    const palau = project(PLACES.palau.lon, PLACES.palau.lat);
    expect(samoa.x).toBeGreaterThan(majuro.x);
    expect(samoa.x - palau.x).toBeLessThan(60 * 100);
    expect(samoa.y).toBeGreaterThan(majuro.y); // south of the equator is lower on the map
  });

  it("frames each view inside the stage at phone and desktop sizes", () => {
    for (const [w, h] of [
      [358, 268],
      [640, 400],
    ] as const) {
      for (const view of Object.keys(VIEW_BOUNDS) as (keyof typeof VIEW_BOUNDS)[]) {
        const cam = cameraFor(view, w, h);
        const b = VIEW_BOUNDS[view];
        const nw = toScreen(cam, project(b.lon[0], b.lat[1]));
        const se = toScreen(cam, project(b.lon[1], b.lat[0]));
        expect(nw.left, view).toBeGreaterThanOrEqual(-0.5);
        expect(nw.top, view).toBeGreaterThanOrEqual(-0.5);
        expect(se.left, view).toBeLessThanOrEqual(w + 0.5);
        expect(se.top, view).toBeLessThanOrEqual(h + 0.5);
      }
    }
  });

  it("keeps every label's pin inside the stage with room for its text at 390px and 1440px", () => {
    // Approximate label box: 7px per character at 11px Oswald, plus the pin offset.
    for (const [w, h] of [
      [322, 242],
      [640, 400],
    ] as const) {
      for (const kind of Object.keys(JOURNEY) as JourneyKind[]) {
        const spec = JOURNEY[kind];
        const cam = cameraFor(spec.view, w, h);
        for (const label of spec.labels) {
          const pin = toScreen(cam, project(PLACES[label.place].lon, PLACES[label.place].lat));
          const width = Math.max(label.text.length, label.sub?.length ?? 0) * 7 + 12;
          const left =
            label.side === "right"
              ? pin.left
              : label.side === "left"
                ? pin.left - width
                : pin.left - width / 2;
          const right = label.side === "left" ? pin.left : left + width;
          const where = `${kind}/${label.place} at ${w}px`;
          expect(left, where).toBeGreaterThanOrEqual(0);
          expect(right, where).toBeLessThanOrEqual(w);
          expect(pin.top, where).toBeGreaterThan(14);
          expect(pin.top, where).toBeLessThan(h - 14);
        }
      }
    }
  });

  it("never lets two labels (or a label and another pin) overlap at 390px or 1440px", () => {
    type Box = { l: number; t: number; r: number; b: number; id: string };
    const overlap = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    for (const [w, h] of [
      [322, 242],
      [640, 400],
    ] as const) {
      for (const kind of Object.keys(JOURNEY) as JourneyKind[]) {
        const spec = JOURNEY[kind];
        const cam = cameraFor(spec.view, w, h);
        const labels: Box[] = [];
        const pins: Box[] = [];
        for (const label of spec.labels) {
          const p = toScreen(cam, project(PLACES[label.place].lon, PLACES[label.place].lat));
          const width = Math.max(label.text.length, label.sub?.length ?? 0) * 7.6;
          const height = label.sub ? 26 : 14;
          const box =
            label.side === "right"
              ? { l: p.left + 10, t: p.top - 7, r: p.left + 10 + width, b: p.top - 7 + height }
              : label.side === "left"
                ? { l: p.left - 10 - width, t: p.top - 7, r: p.left - 10, b: p.top - 7 + height }
                : label.side === "above"
                  ? {
                      l: p.left - width / 2,
                      t: p.top - 9 - height,
                      r: p.left + width / 2,
                      b: p.top - 9,
                    }
                  : {
                      l: p.left - width / 2,
                      t: p.top + 9,
                      r: p.left + width / 2,
                      b: p.top + 9 + height,
                    };
          labels.push({ ...box, id: label.place });
          pins.push({ l: p.left - 6, t: p.top - 6, r: p.left + 6, b: p.top + 6, id: label.place });
        }
        for (let i = 0; i < labels.length; i += 1) {
          for (let j = 0; j < labels.length; j += 1) {
            if (i === j) continue;
            const where = `${kind}: ${labels[i]!.id} vs ${labels[j]!.id} at ${w}px`;
            if (j > i) expect(overlap(labels[i]!, labels[j]!), where).toBe(false);
            expect(overlap(labels[i]!, pins[j]!), `${where} (pin)`).toBe(false);
          }
        }
      }
    }
  });

  it("samples a single continuous camera move ending exactly on the destination", () => {
    const from = cameraFor("guam", 640, 400);
    const region = cameraFor("region", 640, 400);
    const to = cameraFor("palau", 640, 400);
    const frames = cameraKeyframes(
      from,
      [
        { to: region, until: 0.4 },
        { to: region, until: 0.58 },
        { to, until: 1 },
      ],
      640,
      400,
    );
    const offsets = frames.map((f) => f.offset as number);
    expect(offsets[0]).toBe(0);
    expect(offsets[offsets.length - 1]).toBe(1);
    for (let i = 1; i < offsets.length; i += 1) {
      expect(offsets[i]!).toBeGreaterThanOrEqual(offsets[i - 1]!);
    }
    const end = parseCameraTransform(frames[frames.length - 1]!.transform as string)!;
    expect(end.s).toBeCloseTo(to.s, 3);
    expect(end.tx).toBeCloseTo(to.tx, 1);
    // Only transform is animated.
    expect(
      frames.every((f) => Object.keys(f).every((k) => k === "transform" || k === "offset")),
    ).toBe(true);
  });

  it("cuts each arc into short segments starting at Guam", () => {
    const guam = project(PLACES.guam.lon, PLACES.guam.lat);
    const segments = arcSegments(guam, project(PLACES.tutuila.lon, PLACES.tutuila.lat), 14);
    expect(segments).toHaveLength(14);
    expect(segments[0]!.startsWith(`M${guam.x.toFixed(1)},${guam.y.toFixed(1)}`)).toBe(true);
  });

  it("labels only the islands that matter at each stop", () => {
    expect(JOURNEY.saipan.labels.map((l) => l.place)).toEqual(["gualo_rai"]);
    expect(JOURNEY.palau.labels.map((l) => l.place)).toEqual(["malakal"]);
    expect(JOURNEY.samoa.labels.map((l) => l.place)).toEqual(["tafuna"]);
    expect(JOURNEY.export.arcs.map((a) => a.to)).toEqual([
      "yap",
      "chuuk",
      "pohnpei",
      "kosrae",
      "majuro",
    ]);
    expect(JOURNEY.export.viaRegion).toBe(false);
    expect(JOURNEY.today.labels).toHaveLength(4);
  });
});
