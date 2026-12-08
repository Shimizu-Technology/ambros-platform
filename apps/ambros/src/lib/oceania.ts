import { getPublicApiBaseUrl, type PublicMediaAsset } from "./siteSettings";

export interface HoursRow {
  days: string;
  hours: string;
}

export interface BranchHoursSchedule {
  warehouse?: HoursRow[];
  office?: HoursRow[];
  [key: string]: HoursRow[] | undefined;
}

export interface PublicServiceMarket {
  id: number;
  slug: string;
  name: string;
  region_group: "fsm" | "marshall_islands";
  description: string | null;
  sort_order: number;
}

export interface PublicAnnouncement {
  id: number;
  title: string;
  body: string;
  cta_label: string | null;
  cta_url: string | null;
  branch_id: number | null;
  branch_slug: string | null;
  branch_name: string | null;
  timezone: string;
  starts_at: string;
  ends_at: string | null;
}

export interface PublicBranch {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
  timezone: string;
  address: string | null;
  map_url: string | null;
  phone: string | null;
  contact_email: string | null;
  hours_json: BranchHoursSchedule;
  external_consumer_url: string | null;
  external_consumer_label: string | null;
  crest_media: PublicMediaAsset | null;
  hero_media: PublicMediaAsset | null;
  description: string | null;
  sort_order: number;
  service_markets: PublicServiceMarket[];
  announcements: PublicAnnouncement[];
}

export const DEFAULT_OCEANIA_BRANCHES: PublicBranch[] = [
  {
    id: 1,
    slug: "guam-hq",
    name: "Ambros Inc. · Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
    address: "Harmon Industrial Park, Tamuning, GU 96913",
    map_url: "https://maps.google.com/?q=Harmon+Industrial+Park+Guam",
    phone: "+1 (671) 000-1949",
    contact_email: "guam-desk@example.test",
    hours_json: {
      warehouse: [
        { days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" },
        { days: "Saturday", hours: "8:00 AM – 12:00 PM ChST (Will-Call)" },
        { days: "Sunday", hours: "Closed" },
      ],
      office: [
        { days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
    },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description:
      "60,000 sq ft regional headquarters and main Pacific distribution center serving Guam, the Federated States of Micronesia, and the Marshall Islands.",
    sort_order: 1,
    service_markets: [
      {
        id: 1,
        slug: "fsm-yap",
        name: "Yap",
        region_group: "fsm",
        description:
          "Export consolidation and ocean-freight wholesale distribution from Guam HQ to Yap State.",
        sort_order: 1,
      },
      {
        id: 2,
        slug: "fsm-chuuk",
        name: "Chuuk",
        region_group: "fsm",
        description:
          "Scheduled container and wholesale fulfillment serving Weno and Chuuk State retailers.",
        sort_order: 2,
      },
      {
        id: 3,
        slug: "fsm-pohnpei",
        name: "Pohnpei",
        region_group: "fsm",
        description:
          "Beverage, grocery, and commercial supply distribution supporting Kolonia and Pohnpei State.",
        sort_order: 3,
      },
      {
        id: 4,
        slug: "fsm-kosrae",
        name: "Kosrae",
        region_group: "fsm",
        description:
          "Export wholesale fulfillment coordinated through Guam Headquarters for Kosrae State.",
        sort_order: 4,
      },
      {
        id: 5,
        slug: "rmi-majuro-kwajalein",
        name: "Majuro / Kwajalein",
        region_group: "marshall_islands",
        description:
          "Direct Pacific export logistics serving Majuro Atoll and Kwajalein in the Republic of the Marshall Islands.",
        sort_order: 5,
      },
    ],
    announcements: [],
  },
  {
    id: 2,
    slug: "saipan-marpac",
    name: "MarPac Inc. · Saipan",
    territory_code: "MP",
    timezone: "Pacific/Guam",
    address: "Lower Base Industrial Area, Saipan, MP 96950",
    map_url: "https://maps.google.com/?q=Lower+Base+Saipan+MP",
    phone: "+1 (670) 000-1974",
    contact_email: "saipan-desk@example.test",
    hours_json: {
      warehouse: [
        { days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
      office: [
        { days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
    },
    external_consumer_url: "https://currentcnmi.com",
    external_consumer_label: "Visit Current CNMI",
    crest_media: null,
    hero_media: null,
    description:
      "Established in 1974 to serve Saipan, Tinian, and Rota with dedicated warehouse logistics and local island delivery.",
    sort_order: 2,
    service_markets: [],
    announcements: [],
  },
  {
    id: 3,
    slug: "palau-shimbros",
    name: "Shimbros International · Palau",
    territory_code: "PW",
    timezone: "Pacific/Palau",
    address: "Malakal Commercial Port Road, Koror, PW 96940",
    map_url: "https://maps.google.com/?q=Koror+Palau",
    phone: "+680 000-1990",
    contact_email: "palau-desk@example.test",
    hours_json: {
      warehouse: [
        { days: "Mon – Fri", hours: "8:00 AM – 4:30 PM PWT" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
      office: [
        { days: "Mon – Fri", hours: "8:00 AM – 5:00 PM PWT" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
    },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description:
      "Serving Koror and the Republic of Palau since 1990 with chilled beverage, consumer goods, and hospitality distribution.",
    sort_order: 3,
    service_markets: [],
    announcements: [],
  },
  {
    id: 4,
    slug: "american-samoa-sopac",
    name: "South Pacific Distributors · American Samoa",
    territory_code: "AS",
    timezone: "Pacific/Pago_Pago",
    address: "Tafuna Industrial Park, Pago Pago, AS 96799",
    map_url: "https://maps.google.com/?q=Tafuna+Pago+Pago+American+Samoa",
    phone: "+1 (684) 000-2014",
    contact_email: "samoa-desk@example.test",
    hours_json: {
      warehouse: [
        { days: "Mon – Fri", hours: "7:30 AM – 4:00 PM SST" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
      office: [
        { days: "Mon – Fri", hours: "8:00 AM – 4:30 PM SST" },
        { days: "Sat – Sun", hours: "Closed" },
      ],
    },
    external_consumer_url: null,
    external_consumer_label: null,
    crest_media: null,
    hero_media: null,
    description:
      "Serving Tutuila and the Manu'a Islands from Tafuna Industrial Park in Samoa Standard Time (UTC-11).",
    sort_order: 4,
    service_markets: [],
    announcements: [],
  },
];

export function isAnnouncementCurrentlyLive(
  announcement: PublicAnnouncement,
  now: Date = new Date(),
): boolean {
  const startsAt = Date.parse(announcement.starts_at);
  if (!Number.isNaN(startsAt) && startsAt > now.getTime()) {
    return false;
  }
  if (announcement.ends_at) {
    const endsAt = Date.parse(announcement.ends_at);
    if (!Number.isNaN(endsAt) && endsAt <= now.getTime()) {
      return false;
    }
  }
  return true;
}

export function formatBranchLocalClock(
  timezone: string,
  now: Date = new Date(),
): { timeText: string; dateText: string; utcOffsetText: string } {
  try {
    const timeText = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(now);

    const dateText = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(now);

    const offsetParts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const utcOffsetText =
      offsetParts.find((part) => part.type === "timeZoneName")?.value ?? timezone;

    return { timeText, dateText, utcOffsetText };
  } catch {
    return {
      timeText: now.toUTCString(),
      dateText: timezone,
      utcOffsetText: timezone,
    };
  }
}

export async function fetchPublicBranches(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<PublicBranch[]> {
  if (!baseUrl) {
    return DEFAULT_OCEANIA_BRANCHES;
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/branches`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return DEFAULT_OCEANIA_BRANCHES;
    }

    const payload = (await response.json()) as { branches?: PublicBranch[] };
    if (!Array.isArray(payload?.branches) || payload.branches.length === 0) {
      return DEFAULT_OCEANIA_BRANCHES;
    }
    return payload.branches;
  } catch {
    return DEFAULT_OCEANIA_BRANCHES;
  }
}

export async function fetchPublicBranch(
  slug: string,
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<PublicBranch | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  const fallback = DEFAULT_OCEANIA_BRANCHES.find((b) => b.slug === normalizedSlug) ?? null;

  if (!baseUrl) {
    return fallback;
  }

  try {
    const response = await fetch(
      `${baseUrl}/api/v1/public/branches/${encodeURIComponent(normalizedSlug)}`,
      {
        headers: { Accept: "application/json" },
        signal,
      },
    );

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      return fallback;
    }

    const payload = (await response.json()) as { branch?: PublicBranch };
    return payload?.branch ?? fallback;
  } catch {
    return fallback;
  }
}

export async function fetchPublicAnnouncements(options: {
  branchSlug?: string | null;
  baseUrl?: string;
  signal?: AbortSignal;
}): Promise<PublicAnnouncement[]> {
  const baseUrl = options.baseUrl ?? getPublicApiBaseUrl();
  if (!baseUrl) {
    return [];
  }

  const query = options.branchSlug
    ? `?branch_slug=${encodeURIComponent(options.branchSlug.trim().toLowerCase())}`
    : "";

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/announcements${query}`, {
      headers: { Accept: "application/json" },
      signal: options.signal,
    });
    if (!response.ok) {
      return [];
    }

    const payload = (await response.json()) as { announcements?: PublicAnnouncement[] };
    if (!Array.isArray(payload?.announcements)) {
      return [];
    }

    const now = new Date();
    return payload.announcements.filter((item) => isAnnouncementCurrentlyLive(item, now));
  } catch {
    return [];
  }
}
