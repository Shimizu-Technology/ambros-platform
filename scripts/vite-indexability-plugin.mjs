import fs from "node:fs";
import path from "node:path";

const PREVIEW_HOST_PATTERN = /(^|\/\/|\.)shimizu-technology\.com(\/|:|$)/i;

/**
 * `productionOnly` (apps/ambros): SITE_INDEXABLE=true also needs PLATFORM_MODE=production and an
 * https SITE_URL, so one stray flag on a preview build can't switch indexing on.
 */
export function assertIndexabilityGuard({
  appName,
  forceNoIndex = false,
  productionOnly = false,
  env = process.env,
}) {
  const siteIndexable = env.SITE_INDEXABLE === "true";

  if (forceNoIndex && siteIndexable) {
    throw new Error(
      `[indexability-guard] Build aborted for ${appName}: SITE_INDEXABLE=true is forbidden for non-public apps.`,
    );
  }

  if (!siteIndexable) {
    return { isIndexable: false };
  }

  if (productionOnly) {
    const platformMode = (env.PLATFORM_MODE || env.VITE_PLATFORM_MODE || "").trim().toLowerCase();
    if (platformMode !== "production") {
      throw new Error(
        `[indexability-guard] Build aborted for ${appName}: SITE_INDEXABLE=true needs PLATFORM_MODE=production.`,
      );
    }
    if (!/^https:\/\/[^/]+/i.test((env.SITE_URL ?? "").trim())) {
      throw new Error(
        `[indexability-guard] Build aborted for ${appName}: SITE_INDEXABLE=true needs an https SITE_URL.`,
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
      throw new Error(
        `[indexability-guard] Build aborted for ${appName}: SITE_INDEXABLE=true is forbidden on preview host "${candidate}".`,
      );
    }
  }

  return { isIndexable: true };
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

/** dist/_headers: the X-Robots-Tag noindex header only while indexing is off. */
export function renderHeadersFile({ isIndexable }) {
  const headerLines = ["/*"];
  if (!isIndexable) {
    headerLines.push("  X-Robots-Tag: noindex, nofollow, noarchive");
  }
  headerLines.push("  Permissions-Policy: camera=()");
  headerLines.push("  X-Content-Type-Options: nosniff");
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
}) {
  let outDir = "dist";
  let isIndexable = false;

  return {
    name: "ambros-indexability-guard",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      const result = assertIndexabilityGuard({ appName, forceNoIndex, productionOnly });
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
      fs.writeFileSync(path.join(outDir, "_headers"), renderHeadersFile({ isIndexable }), "utf8");
    },
  };
}
