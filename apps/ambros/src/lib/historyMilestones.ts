import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";

export interface PublicHistoryMilestone {
  id: number;
  year_label: string;
  era_slug: string;
  stop_location: string;
  title: string;
  body: string;
  sort_order: number;
  media: PublicMediaAsset | null;
}

export const FALLBACK_HISTORY_MILESTONES: PublicHistoryMilestone[] = [
  {
    id: 1,
    year_label: "1949",
    era_slug: "1949-east-hagatna",
    stop_location: "East Hagåtña, Guam",
    title: "500 Cases in East Hagåtña",
    body: "Ambros Inc. begins wholesale operations in East Hagåtña with a single 500-case shipment and a commitment to reliable island-wide delivery across post-war Guam.",
    sort_order: 10,
    media: null,
  },
  {
    id: 2,
    year_label: "1962–1965",
    era_slug: "1965-tamuning-rebuild",
    stop_location: "Tamuning, Guam",
    title: "Typhoon Karen Rebuild & Tamuning Facility",
    body: "Following Typhoon Karen in 1962, Ambros rebuilds stronger in Tamuning, establishing a dedicated central warehouse and expanding fleet distribution across Guam.",
    sort_order: 20,
    media: null,
  },
  {
    id: 3,
    year_label: "1974",
    era_slug: "1974-saipan-marpac",
    stop_location: "Saipan, CNMI",
    title: "MarPac Expands to the Northern Marianas",
    body: "Sister company MarPac Inc. opens in Saipan, extending wholesale beverage and consumer goods distribution throughout Saipan, Tinian, and Rota.",
    sort_order: 30,
    media: null,
  },
  {
    id: 4,
    year_label: "1990",
    era_slug: "1990-palau-shimbros",
    stop_location: "Koror, Palau",
    title: "Shimbros International Launches in Palau",
    body: "Operations expand southwest to Koror with Shimbros International, strengthening supply-chain reliability across the Republic of Palau and neighboring Micronesia.",
    sort_order: 40,
    media: null,
  },
  {
    id: 5,
    year_label: "2014",
    era_slug: "2014-harmon-hq-samoa",
    stop_location: "Harmon, Guam & Tafuna, Am. Samoa",
    title: "60,000 Sq Ft Harmon HQ & South Pacific Distributors",
    body: "Ambros commissions its modern 60,000-square-foot Harmon headquarters and distribution center while launching South Pacific Distributors in American Samoa.",
    sort_order: 50,
    media: null,
  },
  {
    id: 6,
    year_label: "2024–Today",
    era_slug: "2024-oceania-today",
    stop_location: "All of Oceania",
    title: "75+ Years Serving Four Pacific Island Markets",
    body: "Celebrating milestone anniversaries across Guam, Saipan, Palau, and American Samoa while supporting regional community resilience and seven wholesale divisions.",
    sort_order: 60,
    media: null,
  },
];

export type HistoryMilestonesFetchResult =
  | { ok: true; milestones: PublicHistoryMilestone[] }
  | { ok: false; milestones: PublicHistoryMilestone[] };

export async function fetchPublicHistoryMilestones(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<HistoryMilestonesFetchResult> {
  if (!baseUrl) {
    return { ok: true, milestones: FALLBACK_HISTORY_MILESTONES };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/history_milestones`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return { ok: false, milestones: FALLBACK_HISTORY_MILESTONES };
    }

    const payload = (await response.json()) as {
      history_milestones?: PublicHistoryMilestone[];
    };

    if (!Array.isArray(payload?.history_milestones)) {
      return { ok: false, milestones: FALLBACK_HISTORY_MILESTONES };
    }

    return { ok: true, milestones: payload.history_milestones };
  } catch {
    return { ok: false, milestones: FALLBACK_HISTORY_MILESTONES };
  }
}
