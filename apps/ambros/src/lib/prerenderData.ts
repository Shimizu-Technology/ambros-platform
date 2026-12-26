import type { PrerenderHeroPhoto } from "./heroPrerender";
import { normalizePath } from "./routeMeta";
import {
  DEFAULT_SITE_SETTINGS,
  normalizeCompanyCards,
  normalizeHomeBrandNames,
  type PublicSiteSettings,
} from "./siteSettings";

/**
 * What the build knew when it prerendered a page. It travels in the HTML as a JSON data block
 * (never executed, so the CSP needs no hash), because React's first client render has to match
 * that HTML exactly. The app still asks the API on every load, and the answer replaces all of it.
 */
export interface PrerenderData {
  /** The route this HTML was rendered for ("/about"). */
  path: string;
  settings: Partial<PublicSiteSettings>;
  heroPhoto: PrerenderHeroPhoto | null;
}

/**
 * The wording a page may show before the API answers. Left out on purpose, so they only ever
 * come live from the API: the headquarters address and phone, the accommodation contact, the
 * brand count, and every photo except the hero's (which has its own fail-closed check).
 */
const PRERENDERED_TEXT = [
  "hero_eyebrow",
  "hero_headline",
  "hero_subheadline",
  "hero_then_label",
  "hero_now_label",
  "hero_mosaic_caption",
  "then_now_heading",
  "then_now_lede",
  "then_caption_title",
  "then_caption_text",
  "now_caption_title",
  "now_caption_text",
  "responsible_drinking_notice",
  "applicant_privacy_notice",
  "eeo_statement",
  "footer_greeting",
] as const satisfies readonly (keyof PublicSiteSettings)[];

/** The prerendered wording from the site-settings payload; `{}` when the build got none. */
export function resolvePrerenderSettings(
  path: string,
  payload: unknown,
): Partial<PublicSiteSettings> {
  const raw = (payload as { site_settings?: Record<string, unknown> } | null)?.site_settings;
  if (!raw || typeof raw !== "object") return {};
  const settings: Partial<PublicSiteSettings> = {};
  if (path === "/" && Array.isArray(raw.home_brand_names)) {
    settings.home_brand_names = normalizeHomeBrandNames(raw.home_brand_names);
  }
  // Only the homepage shows the cards.
  if (path === "/" && Array.isArray(raw.company_cards)) {
    settings.company_cards = normalizeCompanyCards(raw.company_cards);
  }
  for (const key of PRERENDERED_TEXT) {
    const value = raw[key];
    if (typeof value === "string") settings[key] = value;
  }
  return settings;
}

/** The app's first settings: the built-in wording with the build's on top. */
export function initialSettingsFrom(data: PrerenderData | null): PublicSiteSettings {
  return data ? { ...DEFAULT_SITE_SETTINGS, ...data.settings } : DEFAULT_SITE_SETTINGS;
}

const DATA_ELEMENT_ID = "prerender-data";

export function renderPrerenderData(data: PrerenderData): string {
  // "<" is escaped so no text in the payload can close the script element.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<script type="application/json" id="${DATA_ELEMENT_ID}">${json}</script>`;
}

/** The page's prerender data, or null when this HTML is a plain shell or is for another route. */
export function readPrerenderData(doc: Document, pathname: string): PrerenderData | null {
  const text = doc.getElementById(DATA_ELEMENT_ID)?.textContent;
  if (!text) return null;
  try {
    const data = JSON.parse(text) as PrerenderData;
    return data.path === normalizePath(pathname) ? data : null;
  } catch {
    return null;
  }
}
