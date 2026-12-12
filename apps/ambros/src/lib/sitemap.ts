/**
 * Build-time sitemap.xml (used by vite.config.ts, unit tested). The fixed routes are always
 * listed. When the build can reach the public API over https, it adds every published brand,
 * event, island company and open job; when it can't (hermetic E2E and Lighthouse builds, or an
 * API outage), the sitemap falls back to the fixed routes and the build still succeeds.
 * Tobacco stays out: the brands list excludes it by default, and its division page isn't listed.
 */

import { normalizeSiteUrl, resolveRouteMeta } from "./routeMeta";

const FETCH_TIMEOUT_MS = 6000;

/** Brand divisions with their own page, minus tobacco (corporate names only, kept out of search). */
const LISTED_DIVISIONS = [
  "beer",
  "wine",
  "liquor",
  "non-alcoholic",
  "sweets-snacks",
  "specialty-other",
] as const;

export const STATIC_SITEMAP_PATHS: readonly string[] = [
  "/",
  "/about",
  "/brands",
  ...LISTED_DIVISIONS.map((slug) => `/brands/${slug}`),
  "/oceania",
  "/careers",
  "/community",
  "/events",
  "/contact",
  "/privacy",
  "/terms",
];

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

type FetchJson = (url: string) => Promise<unknown>;

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

function slugsFrom(
  payload: unknown,
  key: string,
  skip?: (row: Record<string, unknown>) => boolean,
) {
  const rows = (payload as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    .filter((row) => !skip?.(row))
    .map((row) => (typeof row.slug === "string" ? row.slug.trim().toLowerCase() : ""))
    .filter((slug) => SLUG_PATTERN.test(slug));
}

function isTobaccoBrand(row: Record<string, unknown>): boolean {
  return row.category_slug === "tobacco" || row.is_tobacco_corporate_only === true;
}

/**
 * The API's brand, event, island company and job pages. Each list is fetched on its own, so one
 * failing endpoint only drops its own pages. Returns `reachedApi: false` when nothing answered.
 */
export async function fetchApiSitemapPaths(
  apiBaseUrl: string | null | undefined,
  fetchJson: FetchJson = defaultFetchJson,
): Promise<{ paths: string[]; reachedApi: boolean }> {
  const base = (apiBaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base)) return { paths: [], reachedApi: false };

  const sources: Array<[string, (payload: unknown) => string[]]> = [
    [
      "/api/v1/public/brands",
      (p) => slugsFrom(p, "brands", isTobaccoBrand).map((s) => `/brands/${s}`),
    ],
    [
      "/api/v1/public/events?site_scope=ambros",
      (p) => slugsFrom(p, "events").map((s) => `/events/${s}`),
    ],
    ["/api/v1/public/branches", (p) => slugsFrom(p, "branches").map((s) => `/oceania/${s}`)],
    ["/api/v1/public/jobs", (p) => slugsFrom(p, "jobs").map((s) => `/careers/${s}/apply`)],
  ];

  const results = await Promise.allSettled(
    sources.map(async ([endpoint, toPaths]) => toPaths(await fetchJson(`${base}${endpoint}`))),
  );
  const paths = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  return { paths, reachedApi: results.some((result) => result.status === "fulfilled") };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The fixed routes plus any API paths, de-duplicated, as absolute URLs on SITE_URL. */
export function renderSitemapXml(siteUrl: string, apiPaths: readonly string[] = []): string {
  const origin = normalizeSiteUrl(siteUrl);
  // Only served, indexable routes: noindex routes (tobacco) and unknown paths never appear.
  const paths = Array.from(new Set([...STATIC_SITEMAP_PATHS, ...apiPaths])).filter((p) => {
    const entry = resolveRouteMeta(p);
    return entry !== null && !entry.noindex;
  });
  const urls = paths.map((p) => `  <url><loc>${escapeXml(`${origin}${p}`)}</loc></url>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}
