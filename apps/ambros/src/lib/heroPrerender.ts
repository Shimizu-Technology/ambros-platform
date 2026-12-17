/**
 * The photo in the prerendered homepage hero (src/prerender.tsx, unit tested).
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

/** Minimal shell for un-prerendered inner routes, so they never paint another page's content. */
export function renderAppShellMain(): string {
  return `<main><div class="wrap page-intro" aria-busy="true"><p class="kicker">Ambros Inc. · Est. 1949</p></div></main>`;
}
