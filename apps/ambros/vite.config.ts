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
import { fetchApiSitemapPaths, renderSitemapXml } from "./src/lib/sitemap";
import { ambrosCspSources } from "./csp";
import { netlifyPreviewPlugin } from "./vite/netlifyPreview";
import { prerenderPlugin } from "./vite/prerenderPlugin";

const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;
const PRERENDER_FETCH_TIMEOUT_MS = 6000;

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

  const define = {
    // One platform mode for the whole bundle (src/lib/siteSettings.ts getPlatformMode): the
    // VITE_ copy is pinned to the same resolved value.
    __PLATFORM_MODE__: JSON.stringify(platformMode),
    "import.meta.env.VITE_PLATFORM_MODE": JSON.stringify(platformMode),
    // Trimmed here so a blank DSN folds away and the Sentry chunk isn't emitted (src/errorTracking.ts).
    "import.meta.env.VITE_SENTRY_DSN": JSON.stringify((env.VITE_SENTRY_DSN ?? "").trim()),
    __SITE_URL__: JSON.stringify(siteUrl),
    // The footer year in the prerendered HTML; the browser's own clock takes over after hydration.
    __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()),
  };

  return {
    define,
    plugins: [
      react(),
      prerenderPlugin({
        siteUrl,
        platformMode,
        mediaBaseUrl: env.VITE_MEDIA_BASE_URL,
        apiBaseUrl: env.VITE_API_BASE_URL,
        define,
        loadSiteSettings: () => loadPublicSiteSettings(env),
      }),
      netlifyPreviewPlugin(path.join(APP_ROOT, "netlify.toml")),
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
      // The CSP still blocks inline script: script-src lists only exact build hashes. img-src and
      // connect-src name exact origins, never a wildcard (D-29; csp.ts).
      // Not under Vitest (mode "test"), which needs no headers and may run with production env.
      ...(mode === "test"
        ? []
        : [
            createCspPlugin(
              ambrosCspSources(env, {
                platformMode,
                sentryOrigin: sentryIngestOrigin(env.VITE_SENTRY_DSN),
              }),
            ),
          ]),
    ],
    build: {
      rollupOptions: {
        output: {
          // The entry keeps its name across deploys, so an old page can still run it and recover
          // (src/main.tsx). Netlify has browsers revalidate it, like the HTML.
          entryFileNames: "assets/[name].js",
          // The icons several pages share travel together, not as a dozen 0.2 KB files.
          manualChunks(id) {
            if (id.includes("/lucide-react/")) return "icons";
            // Download the renderer alongside the app on a cold visit.
            if (/\/node_modules\/(react-dom|react|scheduler)\//.test(id)) return "react";
          },
        },
      },
    },
    server: {
      port: 5173,
    },
  };
});
