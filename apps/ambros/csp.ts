// Imported by vite.config.ts; unit-tested in src/csp.test.ts, and the built header is checked by
// `pnpm check:ambros-csp` (scripts/check-ambros-csp.mjs).

const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/** The test site's public media bucket: every photo URL the API returns starts with it. */
export const PREVIEW_MEDIA_ORIGIN = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";
/** The test site's private bucket: résumé uploads from the apply form go straight to it. */
export const PREVIEW_UPLOAD_ORIGIN =
  "https://ambros-private-preview.s3.ap-southeast-1.amazonaws.com";
const PREVIEW_BUCKET_PATTERN = /preview/i;

type Env = Record<string, string | undefined>;

function originOf(value: string | undefined): string | null {
  try {
    const url = new URL((value ?? "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The Ambros site's Content-Security-Policy sources (D-29), for createCspPlugin. No wildcard
 * `https:` anywhere: images come from the site itself, data: URIs and the media origins; fetches
 * go to the site, the API, the private upload bucket (résumés), Turnstile and (with a DSN) Sentry.
 *
 * Build env: VITE_API_BASE_URL, VITE_MEDIA_BASE_URL, MEDIA_CDN_BASE_URL (the API's photo base,
 * when it differs from VITE_MEDIA_BASE_URL), AMBROS_UPLOAD_ORIGIN (the private bucket's https
 * origin) and the Sentry ingest origin from VITE_SENTRY_DSN (sentryOrigin). A production build fails
 * closed: it needs an https API, a production media origin (MEDIA_CDN_BASE_URL too when set) and a
 * production upload origin, never a preview bucket and never the preview fallbacks.
 */
export function ambrosCspSources(
  env: Env,
  { platformMode, sentryOrigin }: { platformMode: string; sentryOrigin: string | null },
) {
  const api = originOf(env.VITE_API_BASE_URL);
  const media = originOf(env.VITE_MEDIA_BASE_URL);
  const cdn = originOf(env.MEDIA_CDN_BASE_URL);
  const upload = originOf(env.AMBROS_UPLOAD_ORIGIN);
  if (platformMode === "production") {
    const fail = (message: string) => {
      throw new Error(`PLATFORM_MODE=production needs ${message}.`);
    };
    const productionHttps = (origin: string | null) =>
      Boolean(origin?.startsWith("https://")) && !PREVIEW_BUCKET_PATTERN.test(origin ?? "");
    if (!api?.startsWith("https://")) fail("VITE_API_BASE_URL set to the https API");
    // No preview fallback here: a production build names its own photo hosts or doesn't build.
    if (!productionHttps(media)) {
      fail("VITE_MEDIA_BASE_URL set to the production media CDN (https, not a preview bucket)");
    }
    if ((env.MEDIA_CDN_BASE_URL ?? "").trim() && !productionHttps(cdn)) {
      fail("MEDIA_CDN_BASE_URL, when set, to be an https production origin (not a preview bucket)");
    }
    if (!productionHttps(upload)) {
      fail("AMBROS_UPLOAD_ORIGIN set to the production private bucket's https origin");
    }
  }
  const mediaOrigins = [media ?? PREVIEW_MEDIA_ORIGIN, cdn];
  const only = (values: Array<string | null>) => [
    ...new Set(values.filter((v): v is string => Boolean(v))),
  ];

  return {
    baseSources: {
      "img-src": only(["'self'", "data:", ...mediaOrigins]),
      "connect-src": only([
        "'self'",
        api,
        upload ?? PREVIEW_UPLOAD_ORIGIN,
        TURNSTILE_ORIGIN,
        sentryOrigin,
      ]),
      "frame-src": ["'self'", TURNSTILE_ORIGIN],
    },
    extraSources: {
      "script-src": [TURNSTILE_ORIGIN],
    },
  };
}
