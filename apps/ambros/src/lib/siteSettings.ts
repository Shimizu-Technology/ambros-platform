import { siteSettingsUrl, takeEarlyResponse } from "./earlyRequests";

export interface PublicMediaAsset {
  id: number;
  object_key: string;
  url: string | null;
  alt_text: string;
  license_status: "placeholder" | "needs_rights" | "licensed" | "ambros_official";
  usage_scope: "open_corporate" | "gated_alcohol" | "archival_corporate" | "current_guam";
}

export interface PublicMosaicTile {
  id: number;
  object_key: string;
  url: string;
  alt_text: string;
  focal_point: string | null;
}

/** Open-safe mosaic list, already filtered by the API at read time. */
export interface PublicHeroMosaic {
  target: PublicMediaAsset | null;
  tiles: PublicMosaicTile[];
}

/** One of the four island company cards on the homepage (fixed companies, words from staff). */
export interface PublicCompanyCard {
  branch_slug: string;
  name: string;
  detail: string;
  label: string;
}

/** The headquarters contact, from the Guam island record (Islands screen in the admin). */
export interface PublicHeadquarters {
  name: string;
  address: string | null;
  phone: string | null;
  map_url: string | null;
}

export interface PublicSiteSettings {
  age_gate_copy_version: number;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  hero_then_media: PublicMediaAsset | null;
  hero_now_media: PublicMediaAsset | null;
  /** undefined while loading; null when the API can't be reached. */
  hero_mosaic?: PublicHeroMosaic | null;
  /** Homepage-owned open-page photos; null when unset or filtered out by the API. */
  brands_door_media?: PublicMediaAsset | null;
  team_media?: PublicMediaAsset | null;
  /** Short visible captions (the full alt text stays on each <img>). */
  hero_mosaic_caption?: string | null;
  team_media_caption?: string | null;
  /** The "Then and now" heading, the line under it and the two photo captions. */
  then_now_heading: string;
  then_now_lede: string;
  then_caption_title: string;
  then_caption_text: string;
  now_caption_title: string;
  now_caption_text: string;
  /** The four island company cards, in order. */
  company_cards: PublicCompanyCard[];
  /** Founder story photos (open-corporate rule on the server); null when unset or filtered out. */
  founder_media?: PublicMediaAsset | null;
  founder_family_media?: PublicMediaAsset | null;
  /** The Guam island's address and phone; null when unknown or the island is hidden. */
  headquarters?: PublicHeadquarters | null;
  /** How many brands the directory lists right now; null while unknown. */
  brand_count?: number | null;
  home_brand_names?: string[];
  responsible_drinking_notice: string;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  /** LC-18: the equal opportunity statement and how to ask for an accommodation. */
  eeo_statement?: string;
  accommodation_contact?: string;
  /** When each legal text's words last changed (slice L1), for "Last updated" on its page. */
  terms_updated_at?: string | null;
  privacy_updated_at?: string | null;
  applicant_privacy_notice_updated_at?: string | null;
  footer_greeting: string;
  updated_at?: string;
}

export function normalizeHomeBrandNames(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((name) => typeof name === "string" && name.trim()).slice(0, 5)
    : [];
}

export const DEFAULT_SITE_SETTINGS: PublicSiteSettings = {
  age_gate_copy_version: 1,
  home_brand_names: ["Budweiser", "Bacardi", "Fiji Water", "Huggies", "Ziploc"],
  hero_eyebrow: "A Guam family business, founded 1949",
  hero_headline: "Generations serving Micronesia.",
  hero_subheadline:
    "Beverages, household goods and industrial supplies for Guam, Saipan, Palau and American Samoa.",
  hero_then_label: "Tamuning · 1960s",
  hero_now_label: "Harmon · Today",
  hero_then_media: null,
  hero_now_media: null,
  then_now_heading: "Same family. New address.",
  then_now_lede:
    "Drag across the photo. On the left, the Ypao Road warehouse the team rebuilt after Typhoon Karen. On the right, the Harmon headquarters, opened in 2014.",
  then_caption_title: "Then · Ypao Road, Tamuning",
  then_caption_text: "The warehouse rebuilt after Super Typhoon Karen in 1962.",
  now_caption_title: "Now · Harmon Industrial Park",
  now_caption_text: "The 60,000 sq ft headquarters, opened in 2014.",
  company_cards: [
    {
      branch_slug: "guam-hq",
      name: "Ambros Inc.",
      detail: "Headquarters, Harmon Industrial Park",
      label: "Guam · since 1949",
    },
    {
      branch_slug: "saipan-marpac",
      name: "MarPac",
      detail: "Marianas Pacific Distributors",
      label: "Saipan, Tinian & Rota · since 1974",
    },
    {
      branch_slug: "palau-shimbros",
      name: "Shimbros",
      detail: "Shimbros International",
      label: "Koror, Palau · since 1990",
    },
    {
      branch_slug: "american-samoa-sopac",
      name: "SoPac",
      detail: "South Pacific Distributors",
      label: "Pago Pago, American Samoa · since 2014",
    },
  ],
  headquarters: null,
  brand_count: null,
  responsible_drinking_notice: "21+ · Please enjoy responsibly.",
  terms_markdown: [
    "# Terms of Use",
    "",
    "These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.",
    "",
    "## Responsible Beverage Marketing (21+)",
    "",
    "Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.",
    "",
    "## Tobacco Corporate Information",
    "",
    "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.",
  ].join("\n"),
  privacy_markdown: [
    "# Privacy Policy",
    "",
    "Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.",
    "",
    "## Age checks",
    "",
    "The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.",
  ].join("\n"),
  applicant_privacy_notice:
    "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
  eeo_statement:
    "Ambros Inc. is an equal opportunity employer. We hire and promote based on qualifications and merit, without regard to race, color, religion, sex (including pregnancy, gender identity or expression), sexual orientation, national origin, ancestry, age, disability, genetic information, or honorably discharged veteran or military status, or any other status protected by federal or Guam law. We don't ask about criminal history on our application; any criminal-history check happens only after a conditional job offer, as Guam law requires. We never ask for your social media or personal email passwords. If you need an accommodation to apply or interview because of a disability, pregnancy or religious practice, contact us.",
  accommodation_contact: "Ask for Human Resources at Ambros Inc. headquarters.",
  footer_greeting: "Håfa adai.",
};

const GUAM_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  month: "long",
  day: "numeric",
  year: "numeric",
});

/**
 * "Last updated December 11, 2026", from the newest of the given dates (a page can show more than
 * one text), or null when none is known.
 */
export function lastUpdatedLabel(...dates: Array<string | null | undefined>): string | null {
  const times = dates
    .map((date) => (typeof date === "string" ? Date.parse(date) : Number.NaN))
    .filter((time) => !Number.isNaN(time));
  if (times.length === 0) return null;
  return `Last updated ${GUAM_DATE.format(new Date(Math.max(...times)))}`;
}

export const PREVIEW_CURRENT_GUAM_URL = "https://current.shimizu-technology.com";
export const PRODUCTION_CURRENT_GUAM_URL = "https://currentguam.com";

/**
 * The build's platform mode. One source of truth: vite.config.ts resolves PLATFORM_MODE (then
 * VITE_PLATFORM_MODE) once and defines __PLATFORM_MODE__ from it, so a Netlify site that sets
 * PLATFORM_MODE=production can't be overruled by a leftover VITE_PLATFORM_MODE="preview".
 * VITE_PLATFORM_MODE is only a fallback for code run outside that build.
 */
export function getPlatformMode(): string {
  if (typeof __PLATFORM_MODE__ === "string" && __PLATFORM_MODE__.trim().length > 0) {
    return __PLATFORM_MODE__.trim().toLowerCase();
  }
  const envMode = import.meta.env.VITE_PLATFORM_MODE;
  if (typeof envMode === "string" && envMode.trim().length > 0) {
    return envMode.trim().toLowerCase();
  }
  return "preview";
}

export const PREVIEW_STAFF_ADMIN_URL = "https://admin-ambros.shimizu-technology.com";
export const PRODUCTION_STAFF_ADMIN_URL = "https://admin.ambrosguam.com";

/**
 * Staff sign-in link for the footer. The admin is its own app (one admin for Ambros and
 * Current Guam, with its own Clerk sign-in), so this is always an external https URL:
 * `VITE_ADMIN_URL` when set, otherwise the preview or production admin host.
 */
export function resolveStaffAdminUrl(
  overrideUrl?: string | null,
  platformMode: string = getPlatformMode(),
): string {
  const fallback =
    platformMode.trim().toLowerCase() === "production"
      ? PRODUCTION_STAFF_ADMIN_URL
      : PREVIEW_STAFF_ADMIN_URL;
  const configured = (overrideUrl ?? import.meta.env.VITE_ADMIN_URL ?? "").trim();
  if (configured.length === 0) return fallback;
  try {
    const parsed = new URL(configured);
    return parsed.protocol === "https:" ? parsed.origin : fallback;
  } catch {
    return fallback;
  }
}

export function getPublicApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return "";
}

const UNGATED_CURRENT_GUAM_HOSTS = new Set(["currentguam.com", "www.currentguam.com"]);

/**
 * Always resolves to an external URL for the standalone Current Guam site
 * (`https://current.shimizu-technology.com` in preview, `https://currentguam.com` in production).
 * Refuses un-gated `currentguam.com` outside production by routing to the gated preview host.
 */
export function resolveCurrentGuamTarget(
  overrideUrl?: string | null,
  platformMode: string = getPlatformMode(),
): {
  href: string;
  isExternal: true;
} {
  const normalizedMode = platformMode.trim().toLowerCase();
  const fallbackHref =
    normalizedMode === "production" ? PRODUCTION_CURRENT_GUAM_URL : PREVIEW_CURRENT_GUAM_URL;
  const configured = (overrideUrl ?? import.meta.env.VITE_CURRENT_GUAM_URL ?? "").trim();

  if (configured.length > 0 && /^https?:\/\//i.test(configured)) {
    try {
      const parsed = new URL(configured);
      const hostname = parsed.hostname.toLowerCase();
      if (UNGATED_CURRENT_GUAM_HOSTS.has(hostname) && normalizedMode !== "production") {
        return { href: PREVIEW_CURRENT_GUAM_URL, isExternal: true };
      }
      return { href: configured, isExternal: true };
    } catch {
      return { href: fallbackHref, isExternal: true };
    }
  }

  return { href: fallbackHref, isExternal: true };
}

/** The API's answer, or null when there isn't one: the caller keeps what it is showing. */
export async function fetchPublicSiteSettings(
  baseUrl: string = getPublicApiBaseUrl(),
  signal?: AbortSignal,
): Promise<PublicSiteSettings | null> {
  if (!baseUrl) {
    return null;
  }

  try {
    const url = siteSettingsUrl(baseUrl);
    const response = await (takeEarlyResponse(url) ??
      fetch(url, { headers: { Accept: "application/json" }, signal }));
    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as { site_settings?: Partial<PublicSiteSettings> };
    if (!payload?.site_settings || typeof payload.site_settings !== "object") {
      return null;
    }

    return {
      ...DEFAULT_SITE_SETTINGS,
      ...payload.site_settings,
      // An answer without a usable mosaic means no photo, so a withdrawn one comes down.
      hero_mosaic: normalizeHeroMosaic(payload.site_settings.hero_mosaic) ?? {
        target: null,
        tiles: [],
      },
      hero_then_media: normalizeOpenPageMedia(payload.site_settings.hero_then_media),
      hero_now_media: normalizeOpenPageMedia(payload.site_settings.hero_now_media),
      brands_door_media: normalizeOpenPageMedia(payload.site_settings.brands_door_media),
      team_media: normalizeOpenPageMedia(payload.site_settings.team_media),
      founder_media: normalizeOpenPageMedia(payload.site_settings.founder_media),
      founder_family_media: normalizeOpenPageMedia(payload.site_settings.founder_family_media),
      company_cards: normalizeCompanyCards(payload.site_settings.company_cards),
      headquarters: normalizeHeadquarters(payload.site_settings.headquarters),
      brand_count: normalizeBrandCount(payload.site_settings.brand_count),
      home_brand_names: normalizeHomeBrandNames(payload.site_settings.home_brand_names),
    };
  } catch {
    return null;
  }
}

/** "x% y%" with each value 0–100. */
export const FOCAL_POINT_PATTERN = /^(100|[1-9]?\d)% (100|[1-9]?\d)%$/;

function isHttpsUrl(value: unknown): value is string {
  return typeof value === "string" && /^https:\/\//i.test(value);
}

/** Accepts only an object with an https url; anything else is treated as "no photo". */
export function normalizeOpenPageMedia(value: unknown): PublicMediaAsset | null {
  if (!value || typeof value !== "object") return null;
  const media = value as PublicMediaAsset;
  return isHttpsUrl(media.url) ? media : null;
}

/** A photo the Then and now comparison can show: it always has its address. */
export interface ComparisonPhoto {
  url: string;
  alt_text: string;
}

/** The comparison's photo from a media slot, or null when the slot has no usable photo. */
export function comparisonPhoto(
  media: PublicMediaAsset | null | undefined,
): ComparisonPhoto | null {
  return media?.url ? { url: media.url, alt_text: media.alt_text } : null;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** The four island companies, in order (SiteSetting::COMPANY_CARD_SLUGS on the API). */
const COMPANY_CARD_SLUGS = [
  "guam-hq",
  "saipan-marpac",
  "palau-shimbros",
  "american-samoa-sopac",
] as const;

/**
 * Only well-formed cards for the four known islands, once each and in their fixed order (each
 * links to /oceania/<slug>); anything else keeps the default cards.
 */
export function normalizeCompanyCards(value: unknown): PublicCompanyCard[] {
  if (!Array.isArray(value)) return DEFAULT_SITE_SETTINGS.company_cards;
  const valid = value.filter(
    (card): card is PublicCompanyCard =>
      Boolean(card) &&
      typeof card === "object" &&
      nonEmptyString((card as PublicCompanyCard).branch_slug) &&
      nonEmptyString((card as PublicCompanyCard).name) &&
      typeof (card as PublicCompanyCard).detail === "string" &&
      typeof (card as PublicCompanyCard).label === "string",
  );
  const cards = COMPANY_CARD_SLUGS.flatMap((slug) => {
    const card = valid.find((c) => c.branch_slug === slug);
    return card ? [card] : [];
  });
  return cards.length > 0 ? cards : DEFAULT_SITE_SETTINGS.company_cards;
}

export function normalizeHeadquarters(value: unknown): PublicHeadquarters | null {
  if (!value || typeof value !== "object") return null;
  const hq = value as Partial<PublicHeadquarters>;
  const text = (v: unknown) => (nonEmptyString(v) ? v.trim() : null);
  const address = text(hq.address);
  const phone = text(hq.phone);
  if (!address && !phone) return null;
  return { name: text(hq.name) ?? "", address, phone, map_url: text(hq.map_url) };
}

export function normalizeBrandCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

export function normalizeHeroMosaic(value: unknown): PublicHeroMosaic | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { target?: unknown; tiles?: unknown };
  const target = normalizeOpenPageMedia(raw.target);
  const tiles = Array.isArray(raw.tiles)
    ? raw.tiles
        .filter(
          (tile): tile is PublicMosaicTile =>
            Boolean(tile) && typeof tile === "object" && isHttpsUrl((tile as PublicMosaicTile).url),
        )
        .map((tile) => ({
          ...tile,
          focal_point:
            typeof tile.focal_point === "string" && FOCAL_POINT_PATTERN.test(tile.focal_point)
              ? tile.focal_point
              : null,
        }))
    : [];
  return { target, tiles };
}
