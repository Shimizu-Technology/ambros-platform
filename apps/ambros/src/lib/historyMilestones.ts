import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";
import type { MilestoneMapTarget } from "../components/GuamVillageRouteMap";

export interface PublicHistoryMilestone {
  id: number;
  year_label: string;
  era_slug: string;
  stop_location: string;
  title: string;
  body: string;
  sort_order: number;
  media: PublicMediaAsset | null;
  /** Small milestone photo (p1.14): open-safe media only, filtered by the API on every read. */
  photo?: PublicMediaAsset | null;
  /** Up to three verified facts (sister-company stops), from the private seed. */
  facts?: string[];
  /** Where the stop lights up on the History map, chosen by staff; null: not on the map. */
  map_stop?: MapStopKey | null;
  /** The big number on the stop's card ("500"); null shows the year. */
  big_number?: string | null;
  /** The words under the big number. */
  big_number_caption?: string | null;
}

/** The map places staff can choose (HistoryMilestone::MAP_STOPS on the server). */
export const MAP_STOP_KEYS = [
  "east_hagatna",
  "asan",
  "tamuning",
  "anigua",
  "harmon",
  "guam_island_wide",
  "micronesia",
  "saipan",
  "palau",
  "american_samoa",
  "harmon_american_samoa",
  "all_islands",
] as const;

export type MapStopKey = (typeof MAP_STOP_KEYS)[number];

/**
 * What each map place staff can choose for a stop (admin: History, "Where it is on the map")
 * lights up: the Guam homes, the island pills, how far along the Guam route the truck has come
 * (0..4), and whether the whole island is shaded. A data migration gave every existing stop the
 * place the map used to guess from its slug, so these are the same pictures as before.
 */
export const MAP_STOP_TARGETS: Record<MapStopKey, MilestoneMapTarget> = {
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

export type HistoryMilestonesFetchResult =
  { ok: true; milestones: PublicHistoryMilestone[] } | { ok: false; milestones: []; error: string };

const DEFAULT_TIMELINE_ERROR =
  "Unable to load the heritage timeline right now. Please try again in a moment.";

export async function fetchPublicHistoryMilestones(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<HistoryMilestonesFetchResult> {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (!normalizedBaseUrl) {
    return {
      ok: false,
      milestones: [],
      error: DEFAULT_TIMELINE_ERROR,
    };
  }

  try {
    const response = await fetch(`${normalizedBaseUrl}/api/v1/public/history_milestones`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        milestones: [],
        error: DEFAULT_TIMELINE_ERROR,
      };
    }

    const payload = (await response.json()) as {
      history_milestones?: PublicHistoryMilestone[];
    };

    if (!Array.isArray(payload?.history_milestones)) {
      return {
        ok: false,
        milestones: [],
        error: DEFAULT_TIMELINE_ERROR,
      };
    }

    return {
      ok: true,
      milestones: payload.history_milestones.map((stop) =>
        stop.era_slug === "1982-one-million-cases" && stop.stop_location === "Guam & Chuuk (FSM)"
          ? { ...stop, stop_location: "Guam & Micronesia" }
          : stop,
      ),
    };
  } catch {
    return {
      ok: false,
      milestones: [],
      error: DEFAULT_TIMELINE_ERROR,
    };
  }
}
