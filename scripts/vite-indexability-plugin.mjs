import fs from "node:fs";
import path from "node:path";

const PREVIEW_HOST_PATTERN = /(^|\/\/|\.)shimizu-technology\.com(\/|:|$)/i;

/** Hosts a production (indexable) apps/ambros build may name in SITE_URL. Add www here if chosen. */
export const AMBROS_PRODUCTION_HOSTS = ["ambrosguam.com"];

/** Used for the canonical, sitemap and card URLs when a non-indexable build has no SITE_URL. */
export const DEFAULT_PREVIEW_SITE_URL = "https://ambros.shimizu-technology.com";

const SITE_URL_SHAPE = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;

/**
 * The one SITE_URL rule the guard and the build share: a bare https origin, lower case, with no
 * path, query, port or trailing slash ("https://ambrosguam.com"). Returns the origin, or null.
 */
export function parseSiteUrl(value) {
  const match = SITE_URL_SHAPE.exec((value ?? "").trim());
  return match ? `https://${match[1]}` : null;
}

function abort(appName, reason) {
  throw new Error(`[indexability-guard] Build aborted for ${appName}: ${reason}`);
}

/**
 * Decides whether a build may be indexed, and (for `productionOnly` apps) which site URL its
 * canonicals, sitemap and cards use.
 *
 * `productionOnly` (apps/ambros) is stricter, so a stray flag can't switch indexing on:
 * - SITE_URL, when set, must pass parseSiteUrl or the build fails (never a silent fallback);
 * - on Netlify, any CONTEXT other than `production` (deploy-preview, branch-deploy, dev) always
 *   builds noindex, even on the production site with SITE_INDEXABLE=true;
 * - indexing also needs PLATFORM_MODE=production and a SITE_URL on AMBROS_PRODUCTION_HOSTS.
 */
export function assertIndexabilityGuard({
  appName,
  forceNoIndex = false,
  productionOnly = false,
  productionHosts = AMBROS_PRODUCTION_HOSTS,
  env = process.env,
}) {
  const siteIndexable = env.SITE_INDEXABLE === "true";

  if (forceNoIndex && siteIndexable) {
    abort(appName, "SITE_INDEXABLE=true is forbidden for non-public apps.");
  }

  let siteUrl = null;
  if (productionOnly) {
    const rawSiteUrl = (env.SITE_URL ?? "").trim();
    siteUrl = parseSiteUrl(rawSiteUrl);
    if (rawSiteUrl && !siteUrl) {
      abort(
        appName,
        `SITE_URL "${rawSiteUrl}" must be a bare https origin (no path, query, port or trailing slash), e.g. https://ambrosguam.com.`,
      );
    }
  }

  if (!siteIndexable) {
    return { isIndexable: false, siteUrl: siteUrl ?? DEFAULT_PREVIEW_SITE_URL };
  }

  if (productionOnly) {
    const context = (env.CONTEXT ?? "").trim();
    if (context && context !== "production") {
      console.warn(
        `[indexability-guard] ${appName}: Netlify CONTEXT=${context}, so this build stays noindex.`,
      );
      return { isIndexable: false, siteUrl: siteUrl ?? DEFAULT_PREVIEW_SITE_URL };
    }
    const platformMode = (env.PLATFORM_MODE || env.VITE_PLATFORM_MODE || "").trim().toLowerCase();
    if (platformMode !== "production") {
      abort(appName, "SITE_INDEXABLE=true needs PLATFORM_MODE=production.");
    }
    if (!siteUrl) {
      abort(appName, "SITE_INDEXABLE=true needs SITE_URL set to the production origin.");
    }
    if (!productionHosts.includes(new URL(siteUrl).hostname)) {
      abort(
        appName,
        `SITE_INDEXABLE=true needs SITE_URL on a production host (${productionHosts.join(", ")}), not "${siteUrl}".`,
      );
    }
  }

  const hostCandidates = [
    env.SITE_URL,
    env.URL,
    env.DEPLOY_PRIME_URL,
    env.DEPLOY_URL,
    env.VITE_SITE_URL,
  ].filter(Boolean);

  for (const candidate of hostCandidates) {
    if (PREVIEW_HOST_PATTERN.test(candidate)) {
      abort(appName, `SITE_INDEXABLE=true is forbidden on preview host "${candidate}".`);
    }
  }

  return { isIndexable: true, siteUrl };
}

const NO_INDEX_META = '<meta name="robots" content="noindex,nofollow" />';

/** The page's robots meta: removed when indexable, otherwise exactly one noindex,nofollow tag. */
export function applyRobotsMeta(html, isIndexable) {
  if (isIndexable) {
    return html.replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, "");
  }
  if (/<meta\s+name=["']robots["']/i.test(html)) {
    return html.replace(/<meta\s+name=["']robots["'][^>]*>/i, NO_INDEX_META);
  }
  return html.replace("</head>", `    ${NO_INDEX_META}\n  </head>`);
}

/** robots.txt: `Disallow: /` when off; `Allow: /` plus the sitemap (when the app has one) when on. */
export function renderRobotsTxt({ isIndexable, sitemapUrl = null }) {
  if (!isIndexable) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n${sitemapUrl ? `Sitemap: ${sitemapUrl}\n` : ""}`;
}

/**
 * dist/_headers: the X-Robots-Tag noindex header on every path while indexing is off.
 * `noindexPaths` (pages that stay out of search even in production, and the raw shell files)
 * always get their own noindex block. `permissionsPolicy` is the `/*` Permissions-Policy: every
 * app blocks the camera (`camera=()`) except Current Guam, whose Scan tab reads QR codes in-app
 * after a tap (`camera=(self)`).
 */
export function renderHeadersFile({
  isIndexable,
  noindexPaths = [],
  permissionsPolicy = "camera=()",
}) {
  const headerLines = ["/*"];
  if (!isIndexable) {
    headerLines.push("  X-Robots-Tag: noindex, nofollow, noarchive");
  }
  headerLines.push(`  Permissions-Policy: ${permissionsPolicy}`);
  headerLines.push("  X-Content-Type-Options: nosniff");
  for (const noindexPath of noindexPaths) {
    headerLines.push("", noindexPath, "  X-Robots-Tag: noindex, nofollow");
  }
  headerLines.push("");
  return headerLines.join("\n");
}

/**
 * One switch (SITE_INDEXABLE, checked by assertIndexabilityGuard) drives all three signals: the
 * robots meta in every built page, the X-Robots-Tag header in dist/_headers and robots.txt.
 * `sitemapUrl` adds the `Sitemap:` line to an indexable robots.txt.
 */
export function createIndexabilityPlugin({
  appName,
  forceNoIndex = false,
  productionOnly = false,
  sitemapUrl = null,
  noindexPaths = [],
  env = process.env,
  permissionsPolicy = "camera=()",
}) {
  let outDir = "dist";
  let isIndexable = false;

  return {
    name: "ambros-indexability-guard",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      const result = assertIndexabilityGuard({ appName, forceNoIndex, productionOnly, env });
      isIndexable = result.isIndexable;
    },
    transformIndexHtml(html) {
      return applyRobotsMeta(html, isIndexable);
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;
      fs.writeFileSync(
        path.join(outDir, "robots.txt"),
        renderRobotsTxt({ isIndexable, sitemapUrl }),
        "utf8",
      );
      fs.writeFileSync(
        path.join(outDir, "_headers"),
        renderHeadersFile({ isIndexable, noindexPaths, permissionsPolicy }),
        "utf8",
      );
    },
  };
}
