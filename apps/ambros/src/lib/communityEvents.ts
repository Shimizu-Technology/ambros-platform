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
    body: "Rapid-response potable water coordination with partner suppliers and village mayors following major Pacific typhoons across Guam and Oceania.",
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

export const DEFAULT_PUBLIC_EVENTS: PublicEventDetail[] = [
  {
    id: 1,
    slug: "annual-fishing-derby",
    title: "Ambros Annual Fishing Derby",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: "2027-07-18T20:00:00Z",
    ends_at: "2027-07-19T08:00:00Z",
    venue: "Hagatna Boat Basin, Guam",
    summary:
      "Community pelagic fishing tournament welcoming local anglers, families, and island marine conservation partners.",
    rules_pdf_url: "https://media.shimizu-technology.com/docs/synthetic-fishing-derby-rules.pdf",
    partner_link_url: null,
    source_kind: "curated",
    age_gate_21: false,
    is_sample: false,
    branch: {
      id: 1,
      slug: "guam-hq",
      name: "Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
    },
    media: null,
  },
  {
    id: 2,
    slug: "ambros-wine-soiree",
    title: "Ambros Annual Wine Soiree",
    site_scope: "ambros",
    timezone: "Pacific/Guam",
    starts_at: "2027-09-12T08:00:00Z",
    ends_at: "2027-09-12T12:00:00Z",
    venue: "Tumon Bay Ballroom, Guam",
    summary:
      "Curated fine wine and culinary tasting showcase for hospitality partners and adult guests 21 and older.",
    rules_pdf_url: null,
    partner_link_url: "https://media.shimizu-technology.com/events/wine-soiree-info",
    source_kind: "curated",
    age_gate_21: true,
    is_sample: false,
    branch: {
      id: 1,
      slug: "guam-hq",
      name: "Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
    },
    media: null,
  },
  {
    id: 3,
    slug: "guam-golf-invitational",
    title: "Guam Island Golf Invitational",
    site_scope: "both",
    timezone: "Pacific/Guam",
    starts_at: "2027-10-10T21:00:00Z",
    ends_at: "2027-10-11T05:00:00Z",
    venue: "Mangilao Golf Course, Guam",
    summary:
      "Signature island charity golf tournament supporting local community leagues. Beverage hospitality is strictly 21+.",
    rules_pdf_url: null,
    partner_link_url: "https://golf.shimizu-technology.com",
    source_kind: "hafagolf",
    age_gate_21: true,
    is_sample: false,
    branch: {
      id: 1,
      slug: "guam-hq",
      name: "Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
    },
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
      return `${startDate} · ${startTime} (${safeTz.replace("_", " ")})`;
    }

    const end = new Date(endsAt);
    if (Number.isNaN(end.getTime())) {
      return `${startDate} · ${startTime} (${safeTz.replace("_", " ")})`;
    }

    const endDate = dateFormatter.format(end);
    const endTime = timeFormatter.format(end);

    if (startDate === endDate) {
      return `${startDate} · ${startTime} – ${endTime} (${safeTz.replace("_", " ")})`;
    }
    return `${startDate} – ${endDate} (${safeTz.replace("_", " ")})`;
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
    return { items: DEFAULT_PUBLIC_EVENTS, error: null };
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
    const found = DEFAULT_PUBLIC_EVENTS.find((ev) => ev.slug === normalizedSlug);
    if (!found) {
      return { data: null, notFound: true, error: null };
    }
    const og: PublicEventOg = found.age_gate_21
      ? {
          title: `${found.title} · Ambros Inc.`,
          description: "21+ · Enjoy responsibly. Event details intended for adults 21+ only.",
          image_url: null,
          age_restricted: true,
        }
      : {
          title: `${found.title} · Ambros Inc.`,
          description: found.summary,
          image_url: found.media?.url ?? null,
          age_restricted: false,
        };
    return { data: { event: found, og }, notFound: false, error: null };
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
