/**
 * A brand page isn't prerendered, so on a cold load its API requests used to wait for the app
 * chunk, the page chunk and React's first render. The entry script (main.tsx) runs first and is
 * tiny, so it starts the page's requests itself (the brand and its desks, plus the site settings
 * and notices every page's frame asks for), and each fetch picks its response up when it runs. Each response is handed out once, and only for a short while, so a retry or a later
 * visit always asks the API again.
 *
 * This file is part of the entry script: keep it free of imports.
 */

/** The /brands/<division> pages: not brand pages, so nothing to fetch early. */
const DIVISION_SLUGS = new Set([
  "beer",
  "wine",
  "liquor",
  "non-alcoholic",
  "sweets-snacks",
  "tobacco",
  "specialty-other",
]);

/** Older than this, an unclaimed response is dropped: the page didn't want it in time. */
const MAX_AGE_MS = 15_000;

interface EarlyResponse {
  response: Promise<Response>;
  startedAt: number;
}

const early = new Map<string, EarlyResponse>();

function apiBase(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return typeof configured === "string" ? configured.trim().replace(/\/+$/, "") : "";
}

export function brandDetailUrl(base: string, slug: string): string {
  return `${base}/api/v1/public/brands/${encodeURIComponent(slug.trim().toLowerCase())}`;
}

export function contactDesksUrl(base: string): string {
  return `${base}/api/v1/public/contact_desks`;
}

export function siteSettingsUrl(base: string): string {
  return `${base}/api/v1/public/site_settings`;
}

/** The notices for the whole site; a branch's own notices ask with their own query. */
export function announcementsUrl(base: string): string {
  return `${base}/api/v1/public/announcements`;
}

/** The brand slug a path opens, or null for any other page (divisions included). */
export function brandSlugFromPath(pathname: string): string | null {
  const match = /^\/brands\/([^/]+)\/?$/.exec(pathname);
  if (!match?.[1]) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[1]).trim().toLowerCase();
  } catch {
    return null;
  }
  return slug && !DIVISION_SLUGS.has(slug) ? slug : null;
}

function startRequest(url: string) {
  const response = fetch(url, { headers: { Accept: "application/json" } });
  // A failed early request is the page's to report when it claims it; never an unhandled one.
  response.catch(() => {});
  early.set(url, { response, startedAt: Date.now() });
  return response;
}

/**
 * The brand's logo is the page's largest image, and its address is in the brand response. Asking
 * for it as soon as that response lands, rather than after React draws the page, takes the logo's
 * own round trip off the first screen. The page's <img> then uses the preloaded copy. A visitor
 * who has already moved to another page by then doesn't need it, so nothing is fetched.
 */
function preloadLogo(response: Promise<Response>, slug: string) {
  void response
    // The clone is read here; the page reads the original when it claims it.
    .then((res) => (res.ok ? res.clone().json() : null))
    .then((payload: unknown) => {
      const url = logoUrlOf(payload);
      if (!url || brandSlugFromPath(window.location.pathname) !== slug) return;
      const preloads = document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]');
      if (Array.from(preloads).some((el) => el.getAttribute("href") === url)) return;
      const link = document.createElement("link");
      link.setAttribute("rel", "preload");
      link.setAttribute("as", "image");
      link.setAttribute("href", url);
      link.setAttribute("fetchpriority", "high");
      document.head.appendChild(link);
    })
    .catch(() => {});
}

interface BrandLogoFields {
  brand?: {
    is_tobacco_corporate_only?: unknown;
    category_slug?: unknown;
    logo_media?: { url?: unknown } | null;
  };
}

/**
 * The logo address in a brand response, when it is an https URL. Tobacco listings never show an
 * image (the page leaves the plate out), so they never get a preload either.
 */
export function logoUrlOf(payload: unknown): string | null {
  const brand = (payload as BrandLogoFields | null)?.brand;
  if (!brand || brand.is_tobacco_corporate_only === true || brand.category_slug === "tobacco") {
    return null;
  }
  const url = brand.logo_media?.url;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

/** Called once by main.tsx: starts the requests the opening page will make. */
export function startEarlyRequests(pathname: string, base: string = apiBase()) {
  if (!base.startsWith("https://")) return;
  const slug = brandSlugFromPath(pathname);
  if (!slug) return;
  preloadLogo(startRequest(brandDetailUrl(base, slug)), slug);
  startRequest(contactDesksUrl(base));
  // The page's frame asks for these once the app chunk has run. Left until then, they open their
  // own round trip after the slowest download, and a phone sees the page later.
  startRequest(siteSettingsUrl(base));
  startRequest(announcementsUrl(base));
}

/** The early response for this URL, once, if it is still fresh; otherwise null. */
export function takeEarlyResponse(url: string): Promise<Response> | null {
  const entry = early.get(url);
  if (!entry) return null;
  early.delete(url);
  return Date.now() - entry.startedAt <= MAX_AGE_MS ? entry.response : null;
}

/** Tests only: forget every early response. */
export function resetEarlyRequests() {
  early.clear();
}
