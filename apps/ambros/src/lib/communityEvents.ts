import { friendlyTimeZoneName } from "./oceania";
import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";

export interface PublicCommunityInitiative {
  id: number;
  slug: string;
  title: string;
  metric_highlight: string | null;
  body: string;
  sort_order: number;
  media: PublicMediaAsset | null;
  updated_at?: string;
}

export interface PublicEventBranch {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
  timezone: string;
}

export interface PublicEventItem {
  id: number;
  slug: string;
  title: string;
  site_scope: "ambros" | "current" | "both";
  timezone: string;
  starts_at: string;
  ends_at: string | null;
  venue?: string | null;
  summary?: string | null;
  source_kind?: "curated" | "hafapass" | "hafagolf";
  age_gate_21: boolean;
  is_sample?: boolean;
  branch: PublicEventBranch | null;
  media?: PublicMediaAsset | null;
  og_title?: string;
  og_description?: string;
  updated_at?: string;
}

export interface PublicEventDetail extends PublicEventItem {
  venue: string | null;
  summary: string;
  source_kind: "curated" | "hafapass" | "hafagolf";
  is_sample: boolean;
  media: PublicMediaAsset | null;
  rules_pdf_url: string | null;
  partner_link_url: string | null;
  /** The event is over (slice W4). Its page still opens, without a sign-up link. */
  ended?: boolean;
  /** For an ended event: the next upcoming one with the same name, years aside. */
  next_event?: { slug: string; title: string; starts_at: string } | null;
}

export interface PublicEventOg {
  title: string;
  description: string;
  image_url: string | null;
  age_restricted: boolean;
}

export interface PublicEventDetailResponse {
  event: PublicEventDetail;
  og: PublicEventOg;
}

export const DEFAULT_COMMUNITY_INITIATIVES: PublicCommunityInitiative[] = [
  {
    id: 1,
    slug: "irecycle-guam",
    title: "i*recycle Guam School Program",
    metric_highlight: "11M+ Aluminum Cans Recycled",
    body: "Long-standing island-wide school recycling partnership diverting millions of aluminum cans from Guam landfills while funding local school programs.",
    sort_order: 10,
    media: null,
  },
  {
    id: 2,
    slug: "typhoon-emergency-relief",
    title: "Typhoon Emergency Water Relief",
    metric_highlight: "100,000+ Water Cans Distributed",
    body: "Rapid-response potable water coordination with partner suppliers and village mayors following major Pacific typhoons across Guam and our neighboring islands.",
    sort_order: 20,
    media: null,
  },
  {
    id: 3,
    slug: "veteran-community-support",
    title: "Veteran & Island Community Stewardship",
    metric_highlight: "Proud Veteran-Owned Since 1949",
    body: "Year-round support for island veteran organizations, civic leagues, and regional community fundraisers across Guam, Saipan, Palau, and American Samoa.",
    sort_order: 30,
    media: null,
  },
];

export function formatEventSchedule(
  startsAt: string,
  endsAt: string | null,
  timezone: string,
): string {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) {
    return "Schedule to be announced";
  }

  const safeTz = timezone || "Pacific/Guam";
  const zone = friendlyTimeZoneName(safeTz, start).short;
  try {
    const dateFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const timeFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      hour: "numeric",
      minute: "2-digit",
    });

    const startDate = dateFormatter.format(start);
    const startTime = timeFormatter.format(start);

    if (!endsAt) {
      return `${startDate} · ${startTime} ${zone}`;
    }

    const end = new Date(endsAt);
    if (Number.isNaN(end.getTime())) {
      return `${startDate} · ${startTime} ${zone}`;
    }

    const endDate = dateFormatter.format(end);
    const endTime = timeFormatter.format(end);

    if (startDate === endDate) {
      return `${startDate} · ${startTime} – ${endTime} ${zone}`;
    }
    return `${startDate} – ${endDate} ${zone}`;
  } catch {
    return start.toISOString().slice(0, 10);
  }
}

export async function fetchPublicCommunityInitiatives(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<{ items: PublicCommunityInitiative[]; error: string | null }> {
  if (!baseUrl) {
    return { items: DEFAULT_COMMUNITY_INITIATIVES, error: null };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/community_initiatives`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return {
        items: [],
        error: "We could not load community initiatives right now. Please try again in a moment.",
      };
    }

    const payload = (await response.json()) as {
      community_initiatives?: PublicCommunityInitiative[];
    };
    return {
      items: Array.isArray(payload?.community_initiatives) ? payload.community_initiatives : [],
      error: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { items: [], error: null };
    }
    return {
      items: [],
      error: "We could not load community initiatives right now. Please try again in a moment.",
    };
  }
}

export async function fetchPublicEvents(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<{ items: PublicEventItem[]; error: string | null }> {
  if (!baseUrl) {
    return {
      items: [],
      error: "We could not load upcoming events right now. Please try again in a moment.",
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/events?site_scope=ambros`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return {
        items: [],
        error: "We could not load upcoming events right now. Please try again in a moment.",
      };
    }

    const payload = (await response.json()) as { events?: PublicEventItem[] };
    return {
      items: Array.isArray(payload?.events) ? payload.events : [],
      error: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { items: [], error: null };
    }
    return {
      items: [],
      error: "We could not load upcoming events right now. Please try again in a moment.",
    };
  }
}

export async function fetchPublicEventDetail(
  slug: string,
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<{ data: PublicEventDetailResponse | null; notFound: boolean; error: string | null }> {
  const normalizedSlug = slug.trim().toLowerCase();

  if (!baseUrl) {
    return {
      data: null,
      notFound: false,
      error: "We could not load this event right now. Please try again in a moment.",
    };
  }

  try {
    const response = await fetch(
      `${baseUrl}/api/v1/public/events/${encodeURIComponent(normalizedSlug)}?site_scope=ambros`,
      {
        headers: { Accept: "application/json" },
        signal,
      },
    );
    if (response.status === 404) {
      return { data: null, notFound: true, error: null };
    }
    if (!response.ok) {
      return {
        data: null,
        notFound: false,
        error: "We could not load this event right now. Please try again in a moment.",
      };
    }

    const payload = (await response.json()) as PublicEventDetailResponse;
    if (!payload?.event) {
      return { data: null, notFound: true, error: null };
    }
    return { data: payload, notFound: false, error: null };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { data: null, notFound: false, error: null };
    }
    return {
      data: null,
      notFound: false,
      error: "We could not load this event right now. Please try again in a moment.",
    };
  }
}
