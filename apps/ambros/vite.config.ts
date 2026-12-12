import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {
  assertIndexabilityGuard,
  createIndexabilityPlugin,
} from "../../scripts/vite-indexability-plugin.mjs";
import { createCspPlugin, sentryIngestOrigin } from "../../scripts/vite-csp-plugin.mjs";
import { createFontPreloadPlugin } from "../../scripts/vite-font-preload-plugin.mjs";
import {
  renderAppShellMain,
  renderPrerenderHero,
  resolvePrerenderHeroCopy,
  resolvePrerenderHeroPhoto,
} from "./src/lib/heroPrerender";
import { ROUTE_META, renderRouteShell } from "./src/lib/routeMeta";
import { fetchApiSitemapPaths, renderSitemapXml } from "./src/lib/sitemap";

const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;
const PRERENDER_HERO_MARKER = "<!--AMBROS_PRERENDER_HERO-->";
const PRERENDER_FETCH_TIMEOUT_MS = 6000;
const SITE_URL_TOKEN = /%AMBROS_SITE_URL%/g;

type BuildEnv = Record<string, string | undefined>;

/**
 * Production builds must point at the production media CDN, never the preview bucket.
 * (The prerender only accepts a hero photo hosted on VITE_MEDIA_BASE_URL.)
 */
const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));

function isRealHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function assertMediaBaseUrl(env: BuildEnv, platformMode: string) {
  const base = (env.VITE_MEDIA_BASE_URL ?? "").trim();
  if (platformMode !== "production") return;
  if (!isRealHttpsUrl(base) || PREVIEW_MEDIA_BUCKET_PATTERN.test(new URL(base).hostname)) {
    throw new Error(
      "PLATFORM_MODE=production needs VITE_MEDIA_BASE_URL set to the production media CDN (https, a real host, not the preview bucket).",
    );
  }
}

async function loadPublicSiteSettings(env: BuildEnv): Promise<unknown> {
  // Hermetic builds (E2E) can pin the payload; otherwise ask the public API once per build.
  const fixture = env.AMBROS_PRERENDER_SITE_SETTINGS_FILE?.trim();
  if (fixture) {
    try {
      return JSON.parse(fs.readFileSync(path.resolve(fixture), "utf8"));
    } catch {
      return null;
    }
  }
  const apiBase = (env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//i.test(apiBase)) return null;
  try {
    const response = await fetch(`${apiBase}/api/v1/public/site_settings`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(PRERENDER_FETCH_TIMEOUT_MS),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * Prerenders the settled hero from the public site-settings payload (fail closed: no
 * fetch, an unsafe target or a foreign host gives the empty hero frame), and writes
 * app-shell.html for un-prerendered inner routes so they never paint the homepage hero.
 */
function prerenderHeroPlugin(env: BuildEnv, platformMode: string, siteUrl: string): Plugin {
  let payloadPromise: Promise<unknown> | null = null;
  let outDir = "dist";
  return {
    name: "ambros-prerender-hero",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    async transformIndexHtml(html) {
      if (!html.includes(PRERENDER_HERO_MARKER)) return html;
      const home = ROUTE_META.find((entry) => entry.pattern === "/")!;
      html = renderRouteShell(html.replace(SITE_URL_TOKEN, siteUrl), home, siteUrl, "/");
      payloadPromise ??= loadPublicSiteSettings(env);
      const payload = await payloadPromise;
      const photo = resolvePrerenderHeroPhoto(payload, {
        mediaBaseUrl: env.VITE_MEDIA_BASE_URL,
        platformMode,
      });
      return html.replace(
        PRERENDER_HERO_MARKER,
        renderPrerenderHero(resolvePrerenderHeroCopy(payload), photo),
      );
    },
    writeBundle() {
      const indexPath = path.join(outDir, "index.html");
      if (!fs.existsSync(indexPath)) return;
      const shell = fs
        .readFileSync(indexPath, "utf8")
        .replace(/<main>[\s\S]*?<\/main>/i, renderAppShellMain());
      // The 404 shell names no canonical page.
      const notFoundShell = shell
        .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
        .replace(/\s*<meta\s+property="og:url"[^>]*>/gi, "");
      fs.writeFileSync(path.join(outDir, "app-shell.html"), notFoundShell, "utf8");
      writeRouteShells(outDir, shell, siteUrl);
    },
  };
}

/**
 * One shell per route under dist/shells/ (netlify.toml serves them), each with that page's title,
 * description and sharing tags in <head>. Fixed routes also get their canonical link.
 */
function writeRouteShells(outDir: string, shell: string, siteUrl: string) {
  const shellsDir = path.join(outDir, "shells");
  fs.mkdirSync(shellsDir, { recursive: true });
  for (const entry of ROUTE_META) {
    if (entry.pattern === "/") continue;
    const canonicalPath = entry.pattern.includes(":") ? null : entry.pattern;
    fs.writeFileSync(
      path.join(shellsDir, `${entry.shell}.html`),
      renderRouteShell(shell, entry, siteUrl, canonicalPath),
      "utf8",
    );
  }
}

/**
 * dist/sitemap.xml: the fixed routes plus the API's published slugs when the build can reach
 * it (see src/lib/sitemap.ts). Hermetic builds can pin AMBROS_SITEMAP_SKIP_API=1.
 */
function sitemapPlugin(env: BuildEnv, siteUrl: string): Plugin {
  let outDir = "dist";
  return {
    name: "ambros-sitemap",
    apply: "build",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    async writeBundle() {
      const { paths, reachedApi } =
        env.AMBROS_SITEMAP_SKIP_API === "1"
          ? { paths: [], reachedApi: false }
          : await fetchApiSitemapPaths(env.VITE_API_BASE_URL);
      if (!reachedApi) {
        console.warn("[ambros-sitemap] API not reached; sitemap.xml lists the fixed routes only.");
      }
      fs.writeFileSync(path.join(outDir, "sitemap.xml"), renderSitemapXml(siteUrl, paths), "utf8");
    },
  };
}

export default defineConfig(({ mode }) => {
  // .env.<mode> / .env.local values, with real process env taking precedence.
  const env: BuildEnv = { ...loadEnv(mode, APP_ROOT, ""), ...process.env };
  const platformMode = (env.PLATFORM_MODE || env.VITE_PLATFORM_MODE || "preview")
    .trim()
    .toLowerCase();
  if (mode !== "test") assertMediaBaseUrl(env, platformMode);
  // One SITE_URL rule for the guard and the build: a malformed value fails here, and an
  // indexable build must name a production host (scripts/vite-indexability-plugin.mjs).
  const { siteUrl } = assertIndexabilityGuard({
    appName: "apps/ambros",
    productionOnly: true,
    env,
  });

  return {
    define: {
      __PLATFORM_MODE__: JSON.stringify(platformMode),
      // Trimmed here so a blank DSN folds away and the Sentry chunk isn't emitted (src/errorTracking.ts).
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify((env.VITE_SENTRY_DSN ?? "").trim()),
      __SITE_URL__: JSON.stringify(siteUrl),
    },
    plugins: [
      react(),
      prerenderHeroPlugin(env, platformMode, siteUrl),
      sitemapPlugin(env, siteUrl),
      tailwindcss(),
      // Every page sets headings in Fraunces and labels in Oswald; the italic cut stays lazy.
      createFontPreloadPlugin({
        patterns: [/^fraunces-latin-opsz-normal-.*\.woff2$/, /^oswald-latin-500-normal-.*\.woff2$/],
      }),
      // SITE_INDEXABLE drives the robots meta, X-Robots-Tag (dist/_headers) and robots.txt
      // together; it needs PLATFORM_MODE=production, a production SITE_URL and (on Netlify)
      // CONTEXT=production. Tobacco and the raw shell files stay noindex in every build.
      createIndexabilityPlugin({
        appName: "apps/ambros",
        productionOnly: true,
        sitemapUrl: `${siteUrl}/sitemap.xml`,
        noindexPaths: ["/brands/tobacco", "/shells/*", "/app-shell.html"],
        env,
      }),
      // Spec v8 §4.0: no age gate on Ambros, so no gated route shells and no gate scripts.
      // The CSP still blocks inline script: script-src lists only exact build hashes.
      createCspPlugin({
        extraSources: {
          "script-src": ["https://challenges.cloudflare.com"],
          "frame-src": ["'self'", "https://challenges.cloudflare.com"],
          "connect-src": [
            "https://challenges.cloudflare.com",
            // Error tracking (D-24): only when the build has VITE_SENTRY_DSN.
            ...[sentryIngestOrigin(env.VITE_SENTRY_DSN)].filter((o): o is string => Boolean(o)),
          ],
        },
      }),
    ],
    server: {
      port: 5173,
    },
  };
});
