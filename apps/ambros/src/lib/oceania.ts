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

export type FetchPublicBranchesResult =
  { status: "ok"; branches: PublicBranch[] } | { status: "error"; message: string };

export type FetchPublicBranchResult =
  | { status: "ok"; branch: PublicBranch }
  | { status: "not_found" }
  | { status: "error"; message: string };

export const BRANCH_HOURS_UNAVAILABLE_MESSAGE = "Branch hours are unavailable right now.";

export const OCEANIA_HUB_LINKS = [
  { slug: "guam-hq", label: "Guam" },
  { slug: "saipan-marpac", label: "Saipan" },
  { slug: "palau-shimbros", label: "Palau" },
  { slug: "american-samoa-sopac", label: "American Samoa" },
] as const;

const DUMMY_ORIGIN = "https://ambros.invalid";

function hasUnsafeUrlChars(url: string): boolean {
  for (let i = 0; i < url.length; i += 1) {
    const code = url.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

export function isSafeAnnouncementRelativePath(url: string): boolean {
  if (!url || hasUnsafeUrlChars(url)) return false;
  if (!url.startsWith("/") || url.startsWith("//")) return false;
  try {
    const resolved = new URL(url, DUMMY_ORIGIN);
    return resolved.origin === DUMMY_ORIGIN;
  } catch {
    return false;
  }
}

export function isSafeAnnouncementHttpsUrl(url: string): boolean {
  if (!url || hasUnsafeUrlChars(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function normalizeHoursRows(value: unknown): HoursRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is HoursRow =>
      Boolean(row) &&
      typeof row === "object" &&
      typeof (row as Record<string, unknown>).days === "string" &&
      typeof (row as Record<string, unknown>).hours === "string",
  );
}

export function isAnnouncementCurrentlyLive(
  announcement: PublicAnnouncement,
  now: Date = new Date(),
): boolean {
  const startsAt = Date.parse(announcement.starts_at);
  if (Number.isNaN(startsAt) || startsAt > now.getTime()) {
    return false;
  }
  if (announcement.ends_at !== null && announcement.ends_at !== undefined) {
    const endsAt = Date.parse(announcement.ends_at);
    if (Number.isNaN(endsAt) || endsAt <= now.getTime()) {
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
): Promise<FetchPublicBranchesResult> {
  if (!baseUrl) {
    return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/public/branches`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }

    const payload = (await response.json()) as { branches?: PublicBranch[] };
    if (!Array.isArray(payload?.branches)) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }
    return { status: "ok", branches: payload.branches };
  } catch {
    return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
  }
}

export async function fetchPublicBranch(
  slug: string,
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<FetchPublicBranchResult> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!baseUrl) {
    return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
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
      return { status: "not_found" };
    }
    if (!response.ok) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }

    const payload = (await response.json()) as { branch?: PublicBranch };
    if (!payload?.branch) {
      return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
    }
    return { status: "ok", branch: payload.branch };
  } catch {
    return { status: "error", message: BRANCH_HOURS_UNAVAILABLE_MESSAGE };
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
