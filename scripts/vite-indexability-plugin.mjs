import fs from "node:fs";
import path from "node:path";

const PREVIEW_HOST_PATTERN = /(^|\/\/|\.)shimizu-technology\.com(\/|:|$)/i;

export function assertIndexabilityGuard({ appName, forceNoIndex = false, env = process.env }) {
  const siteIndexable = env.SITE_INDEXABLE === "true";

  if (forceNoIndex && siteIndexable) {
    throw new Error(
      `[indexability-guard] Build aborted for ${appName}: SITE_INDEXABLE=true is forbidden for non-public apps.`,
    );
  }

  if (!siteIndexable) {
    return { isIndexable: false };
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

export function createIndexabilityPlugin({ appName, forceNoIndex = false }) {
  let outDir = "dist";
  let isIndexable = false;

  return {
    name: "ambros-indexability-guard",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      const result = assertIndexabilityGuard({ appName, forceNoIndex });
      isIndexable = result.isIndexable;
    },
    transformIndexHtml(html) {
      const noIndexMeta = '<meta name="robots" content="noindex,nofollow" />';
      if (isIndexable) {
        return html.replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, "");
      }
      if (/<meta\s+name=["']robots["']/i.test(html)) {
        return html.replace(/<meta\s+name=["']robots["'][^>]*>/i, noIndexMeta);
      }
      return html.replace("</head>", `    ${noIndexMeta}\n  </head>`);
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;

      const robotsContent = isIndexable
        ? "User-agent: *\nAllow: /\n"
        : "User-agent: *\nDisallow: /\n";
      fs.writeFileSync(path.join(outDir, "robots.txt"), robotsContent, "utf8");

      const headerLines = ["/*"];
      if (!isIndexable) {
        headerLines.push("  X-Robots-Tag: noindex, nofollow, noarchive");
      }
      headerLines.push("  Permissions-Policy: camera=()");
      headerLines.push("  X-Content-Type-Options: nosniff");
      headerLines.push("");
      fs.writeFileSync(path.join(outDir, "_headers"), headerLines.join("\n"), "utf8");
    },
  };
}
