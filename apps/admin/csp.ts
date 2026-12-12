// Imported by vite.config.ts; unit-tested in src/csp.test.ts, and the built header is checked by
// `pnpm check:admin-csp` (scripts/check-admin-csp.mjs).

const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
const CLERK_IMAGES_ORIGIN = "https://img.clerk.com";
/**
 * Clerk Protect, Clerk's bot and fraud check: clerk-js loads its script from the CDN, which then
 * probes per-instance hosts under client.protect.clerk.com on several ports (seen in a real sign-in
 * on the Clerk dev instance). Both are Clerk's own domains.
 */
const CLERK_PROTECT_ORIGIN = "https://cdn.protect.clerk.com";
const CLERK_PROTECT_PROBES = "https://*.client.protect.clerk.com:*";
const DEFAULT_API_BASE_URL = "http://localhost:3000";
/** The test site's media bucket, the same default as src/lib/siteLinks.ts. */
const PREVIEW_MEDIA_BASE_URL = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";
/** The test site's private bucket: photo and paper-application uploads go straight to it. */
const PREVIEW_UPLOAD_ORIGIN = "https://ambros-private-preview.s3.ap-southeast-1.amazonaws.com";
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
 * Clerk's Frontend API origin, from the publishable key ("pk_live_" or "pk_test_" + base64 of
 * "<host>$"), the same way Clerk's SDK finds it. clerk-js loads from there and every sign-in call
 * goes there. Null without a key (the admin then shows its "not set up" screen and loads nothing).
 */
export function clerkFrontendApiOrigin(publishableKey: string | undefined): string | null {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec((publishableKey ?? "").trim());
  if (!match?.[1]) return null;
  const host = Buffer.from(match[1], "base64").toString("utf8").replace(/\$$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) {
    throw new Error("VITE_CLERK_PUBLISHABLE_KEY doesn't decode to a Clerk Frontend API host.");
  }
  return `https://${host}`;
}

/**
 * The admin's Content-Security-Policy sources (D-28), for createCspPlugin. Scripts only from the
 * admin itself, Clerk (its Frontend API and Clerk Protect) and Turnstile (Clerk's bot check); fetches
 * to the API, Clerk, the private
 * upload bucket, Turnstile and (with a DSN) Sentry; images from the admin, Clerk's avatars, the
 * media origins and blob: previews of photos being uploaded. frame-ancestors 'none' (with
 * X-Frame-Options: DENY) stops the admin being framed.
 *
 * Build env: VITE_API_BASE_URL, VITE_CLERK_PUBLISHABLE_KEY, VITE_CURRENT_MEDIA_BASE_URL,
 * MEDIA_CDN_BASE_URL (the API's photo base, when it differs), ADMIN_UPLOAD_ORIGIN (the private
 * bucket's https origin) and VITE_SENTRY_DSN's ingest origin (sentryOrigin). A production build
 * must name a real upload origin, never the preview bucket.
 */
export function adminCspSources(
  env: Env,
  { platformMode, sentryOrigin }: { platformMode: string; sentryOrigin: string | null },
) {
  const apiOrigin = originOf(env.VITE_API_BASE_URL) ?? originOf(DEFAULT_API_BASE_URL)!;
  const clerk = clerkFrontendApiOrigin(env.VITE_CLERK_PUBLISHABLE_KEY);
  const mediaOrigins = [
    originOf(env.VITE_CURRENT_MEDIA_BASE_URL) ?? PREVIEW_MEDIA_BASE_URL,
    originOf(env.MEDIA_CDN_BASE_URL),
  ];
  const upload = originOf(env.ADMIN_UPLOAD_ORIGIN);
  if (platformMode === "production") {
    if (!upload || !upload.startsWith("https://") || PREVIEW_BUCKET_PATTERN.test(upload)) {
      throw new Error(
        "PLATFORM_MODE=production needs ADMIN_UPLOAD_ORIGIN set to the production private bucket's https origin.",
      );
    }
  }
  const uploadOrigin = upload ?? PREVIEW_UPLOAD_ORIGIN;
  const only = (values: Array<string | null>) => [
    ...new Set(values.filter((v): v is string => Boolean(v))),
  ];

  return {
    baseSources: {
      "img-src": only(["'self'", "data:", "blob:", CLERK_IMAGES_ORIGIN, ...mediaOrigins]),
      "connect-src": only([
        "'self'",
        apiOrigin,
        clerk,
        clerk && CLERK_PROTECT_ORIGIN,
        clerk && CLERK_PROTECT_PROBES,
        uploadOrigin,
        TURNSTILE_ORIGIN,
        sentryOrigin,
      ]),
      // Clerk runs a web worker from a blob: URL; photo downscaling runs one from the admin.
      "worker-src": ["'self'", "blob:"],
      "frame-src": ["'self'", TURNSTILE_ORIGIN],
    },
    extraSources: {
      "script-src": only([clerk, clerk && CLERK_PROTECT_ORIGIN, TURNSTILE_ORIGIN]),
    },
    extraHeaders: { "X-Frame-Options": "DENY" },
  };
}
