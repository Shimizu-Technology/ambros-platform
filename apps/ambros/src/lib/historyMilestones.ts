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
  /** Small milestone photo (p1.14): open-safe media only, filtered by the API on every read. */
  photo?: PublicMediaAsset | null;
  /** Up to three verified facts (sister-company stops), from the private seed. */
  facts?: string[];
}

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

    return { ok: true, milestones: payload.history_milestones };
  } catch {
    return {
      ok: false,
      milestones: [],
      error: DEFAULT_TIMELINE_ERROR,
    };
  }
}
