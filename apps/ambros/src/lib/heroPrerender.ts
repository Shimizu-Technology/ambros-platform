/**
 * Build-time prerender of the settled homepage hero (used by vite.config.ts, unit tested).
 *
 * The photo comes ONLY from the public site-settings payload, which the API has already passed
 * through MediaAsset#open_page_safe?. This module re-checks the shape and fails closed: if the
 * payload is missing, malformed, not https, not on the configured media host, or (in
 * production) not licensed, the prerender renders the empty hero frame (headline on paper, no
 * photo). It never falls back to a hardcoded photo.
 */

export interface PrerenderHeroPhoto {
  url: string;
  alt: string;
}

export interface PrerenderHeroCopy {
  eyebrow: string;
  headline: string;
  lede: string;
}

export const PRERENDER_HERO_DEFAULT_COPY: PrerenderHeroCopy = {
  eyebrow: "Ambros Inc. · Family-owned since 1949",
  headline: "Generations serving Micronesia.",
  lede: "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949.",
};

const OPEN_PAGE_SCOPES = new Set(["open_corporate", "archival_corporate"]);
const UNSERVEABLE_PRODUCTION_LICENSES = new Set(["placeholder", "needs_rights"]);

function hostOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function resolvePrerenderHeroPhoto(
  payload: unknown,
  options: { mediaBaseUrl: string | null | undefined; platformMode: string },
): PrerenderHeroPhoto | null {
  const settings = (payload as { site_settings?: { hero_mosaic?: { target?: unknown } } } | null)
    ?.site_settings;
  const target = settings?.hero_mosaic?.target as
    | { url?: unknown; alt_text?: unknown; usage_scope?: unknown; license_status?: unknown }
    | null
    | undefined;
  if (!target || typeof target !== "object") return null;
  if (typeof target.url !== "string") return null;

  const photoHost = hostOf(target.url);
  const mediaHost = options.mediaBaseUrl ? hostOf(options.mediaBaseUrl) : null;
  if (!photoHost || !mediaHost || photoHost !== mediaHost) return null;
  if (typeof target.usage_scope !== "string" || !OPEN_PAGE_SCOPES.has(target.usage_scope)) {
    return null;
  }
  if (
    options.platformMode === "production" &&
    (typeof target.license_status !== "string" ||
      UNSERVEABLE_PRODUCTION_LICENSES.has(target.license_status))
  ) {
    return null;
  }

  return {
    url: target.url,
    alt: typeof target.alt_text === "string" ? target.alt_text : "",
  };
}

export function resolvePrerenderHeroCopy(payload: unknown): PrerenderHeroCopy {
  const settings = (payload as { site_settings?: Record<string, unknown> } | null)?.site_settings;
  const pick = (key: string, fallback: string) => {
    const value = settings?.[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
  };
  return {
    eyebrow: pick("hero_eyebrow", PRERENDER_HERO_DEFAULT_COPY.eyebrow),
    headline: pick("hero_headline", PRERENDER_HERO_DEFAULT_COPY.headline),
    lede: pick("hero_subheadline", PRERENDER_HERO_DEFAULT_COPY.lede),
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The settled hero as static HTML (same classes as <MosaicHero>, so it paints styled). */
export function renderPrerenderHero(copy: PrerenderHeroCopy, photo: PrerenderHeroPhoto | null) {
  const frame = photo
    ? `<figure class="hero-frame"><img class="hero-photo" src="${escapeHtml(photo.url)}" alt="${escapeHtml(photo.alt)}" fetchpriority="high" decoding="async" /></figure>`
    : `<figure class="hero-frame hero-frame--empty" aria-hidden="true"></figure>`;
  return [
    `<section class="hero hero--mosaic is-settled no-play" aria-labelledby="hero-title" data-prerender-hero>`,
    `<div class="hero-stage">`,
    `<div class="wrap hero-copy">`,
    `<div class="hero-head"><p class="kicker">${escapeHtml(copy.eyebrow)}</p><h1 class="h1" id="hero-title">${escapeHtml(copy.headline)}</h1></div>`,
    `<div class="hero-side"><p class="hero-lede">${escapeHtml(copy.lede)}</p>`,
    `<div class="actions"><a class="btn btn-primary" href="/about">Our story</a><a class="btn btn-secondary" href="/brands">See our brands</a></div></div>`,
    `</div>`,
    frame,
    `</div>`,
    `</section>`,
  ].join("");
}

/** Minimal shell for un-prerendered inner routes, so they never paint the homepage hero. */
export function renderAppShellMain(): string {
  return `<main><div class="wrap page-intro" aria-busy="true"><p class="kicker">Ambros Inc. · Est. 1949</p></div></main>`;
}

/** Reads the prerendered settled photo from the DOM before React replaces it. */
export function readPrerenderedHeroPhoto(doc: Document | undefined = globalThis.document) {
  const img = doc?.querySelector<HTMLImageElement>("[data-prerender-hero] img.hero-photo");
  const url = img?.getAttribute("src");
  if (!img || !url || !/^https:\/\//i.test(url)) return null;
  return { url, alt: img.getAttribute("alt") ?? "" };
}
