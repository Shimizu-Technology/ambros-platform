import fs from "node:fs";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { matchPath } from "react-router-dom";
import { legacyPaths } from "./src/lib/legacyPatterns";
import { APP_PATHS, rewrites } from "./src/lib/routes";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { LOGO_BLACK, LOGO_WHITE, mediaUrl, PREVIEW_MEDIA_BASE_URL } from "./src/lib/config";
import { checkRewardsSettings, rewardsMode } from "./src/lib/rewardsMode";
import { CATALOG_FEED, STARTUP_FEEDS } from "./src/lib/startupFeeds";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createCspPlugin, sentryIngestOrigin } from "../../scripts/vite-csp-plugin.mjs";
import { createFontPreloadPlugin } from "../../scripts/vite-font-preload-plugin.mjs";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

function originOf(value: string | undefined): string | null {
  try {
    const url = new URL((value ?? "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Current Guam's CSP. No inline script by keyword (script-src is 'self', Turnstile and the exact
 * hashes of any inline <script>), images only from the media origin, and fetches only to the API
 * and Turnstile (and Sentry's ingest origin when the build has VITE_SENTRY_DSN). The Rewards refresh
 * token lives in an HttpOnly cookie. The access token stays in memory.
 * `pnpm check:current-csp` asserts the emitted header.
 */
export function currentCspSources(env: Record<string, string | undefined>) {
  const apiOrigin = originOf(env.VITE_API_BASE_URL);
  const sentryOrigin = sentryIngestOrigin(env.VITE_SENTRY_DSN);
  const mediaOrigin = originOf(env.VITE_MEDIA_BASE_URL) ?? originOf(PREVIEW_MEDIA_BASE_URL)!;
  return {
    baseSources: {
      "img-src": ["'self'", "data:", mediaOrigin],
      "connect-src": ["'self'", ...(apiOrigin ? [apiOrigin] : [])],
    },
    extraSources: {
      "script-src": [TURNSTILE_ORIGIN],
      "frame-src": ["'self'", TURNSTILE_ORIGIN],
      "connect-src": [TURNSTILE_ORIGIN, ...(sentryOrigin ? [sentryOrigin] : [])],
    },
  };
}

/**
 * `vite preview` (and so the e2e suite) serves the exact CSP and Permissions-Policy the build
 * wrote to dist/_headers, the same ones Netlify serves, so a header that breaks the app fails the
 * tests. Read per request: the preview server outlives a single build.
 */
function previewHeadersFromBuild(): Plugin {
  let outDir = path.join(APP_ROOT, "dist");
  return {
    name: "current-preview-built-headers",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        // Mirrors netlify.toml: the printed-QR landings send no referrer, so a code in /s/{code}
        // never reaches another request's Referer. The e2e suite checks this.
        const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
        if (
          /^\/(scan\/?|s\/[^/?#]+)?$/.test(pathname) ||
          legacyPaths.some((p) => matchPath(p, pathname))
        ) {
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Referrer-Policy", "no-referrer");
        }
        try {
          const headers = fs.readFileSync(path.join(outDir, "_headers"), "utf8");
          const csp = headers.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im)?.[1];
          if (csp) res.setHeader("Content-Security-Policy", csp.trim());
          // The camera policy too, so the Scan tab's in-app camera e2e runs under the real header.
          const permissions = headers.match(/^\s*Permissions-Policy\s*:\s*(.+)$/im)?.[1];
          if (permissions) res.setHeader("Permissions-Policy", permissions.trim());
        } catch {
          // No build yet: serve without a CSP.
        }
        // Mirror the Netlify fallback for document requests in the built-app tests.
        if (
          req.headers.accept?.includes("text/html") &&
          !APP_PATHS.some((pattern) => matchPath(pattern, pathname)) &&
          !fs.existsSync(path.join(outDir, pathname))
        ) {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          res.end(fs.readFileSync(path.join(outDir, "index.html")));
          return;
        }
        next();
      });
    },
  };
}

/**
 * Opens the connections to the media and API hosts while the app bundle downloads, and asks for
 * what every page needs from them: the header's logos and the feeds AppState reads. A phone
 * otherwise finds those only after the bundle has run, a few round trips later (p3.02).
 *
 * Only fixed addresses belong here, never content: a promotion's photo, stock or wording named in
 * the HTML would outlive a change staff made after the build.
 */
function originHintsPlugin(env: Record<string, string | undefined>): Plugin {
  const media = originOf(env.VITE_MEDIA_BASE_URL) ?? originOf(PREVIEW_MEDIA_BASE_URL);
  const mediaBase = (env.VITE_MEDIA_BASE_URL ?? "").trim() || PREVIEW_MEDIA_BASE_URL;
  const api = originOf(env.VITE_API_BASE_URL);
  const feeds =
    rewardsMode(env.VITE_CURRENT_REWARDS_MODE ?? "") === "native"
      ? STARTUP_FEEDS
      : STARTUP_FEEDS.filter((feed) => feed !== CATALOG_FEED);
  const apiBase = (env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return {
    name: "current-origin-hints",
    transformIndexHtml: () => [
      ...(media
        ? [
            { tag: "link", attrs: { rel: "preconnect", href: media }, injectTo: "head" as const },
            ...[LOGO_WHITE, LOGO_BLACK].map((logo) => ({
              tag: "link",
              attrs: { rel: "preload", href: mediaUrl(logo, mediaBase), as: "image" },
              injectTo: "head" as const,
            })),
          ]
        : []),
      ...(api
        ? [
            {
              tag: "link",
              attrs: { rel: "preconnect", href: api, crossorigin: "" },
              injectTo: "head" as const,
            },
            ...feeds.map((feed) => ({
              tag: "link",
              attrs: { rel: "preload", href: `${apiBase}${feed}`, as: "fetch", crossorigin: "" },
              injectTo: "head" as const,
            })),
          ]
        : []),
    ],
  };
}

/** Starts the app's main file (src/startApp.tsx) downloading with the HTML, alongside main.tsx. */
function appPreloadPlugin(): Plugin {
  return {
    name: "current-app-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (_html, ctx) => {
        const app = Object.values(ctx.bundle ?? {}).find(
          (file) => file.type === "chunk" && file.name === "startApp",
        );
        if (!app) throw new Error("current-app-preload: the build has no startApp file");
        return [
          {
            tag: "link",
            attrs: { rel: "modulepreload", href: `/${app.fileName}`, crossorigin: "" },
            injectTo: "head",
          },
        ];
      },
    },
  };
}

// Spec v9 §4.0b: Current Guam has no site-wide age gate. Browsing is open on every route and the
// 21+ check happens once, on the server, at Rewards Join. No gate plugin, no gate scripts.
export default defineConfig(({ command, mode }) => {
  const env: Record<string, string | undefined> = {
    ...loadEnv(mode, APP_ROOT, ""),
    ...process.env,
  };
  const siteUrl = (env.SITE_URL || "https://current.shimizu-technology.com")
    .trim()
    .replace(/\/+$/, "");

  checkRewardsSettings(env, siteUrl);

  // PLATFORM_MODE is the single source of truth, compiled in as __PLATFORM_MODE__. A stray
  // VITE_PLATFORM_MODE that disagrees fails the build instead of silently winning.
  const pm = (env.PLATFORM_MODE ?? "").trim().toLowerCase();
  const vpm = (env.VITE_PLATFORM_MODE ?? "").trim().toLowerCase();
  if (pm && vpm && pm !== vpm) {
    throw new Error(
      `PLATFORM_MODE (${pm}) and VITE_PLATFORM_MODE (${vpm}) disagree. Set PLATFORM_MODE only.`,
    );
  }
  const platformMode = pm || vpm || "preview";
  // Fail closed: a typo such as "prod" must not build a preview bundle with demo controls.
  if (platformMode !== "preview" && platformMode !== "production") {
    throw new Error(`PLATFORM_MODE must be "preview" or "production" (got "${platformMode}").`);
  }

  // Demo content (fixture drops, events and catalog, the drop-state strip, Member view, ?as= and
  // ?drop=, the simulated scan) is its own switch, compiled in as __DEMO_CONTENT__. It is off for
  // every build unless VITE_DEMO_CONTENT=true (the e2e suite), and on for the dev server and
  // Vitest. The preview site builds with it off: production content on preview infrastructure.
  const demoRaw = (env.VITE_DEMO_CONTENT ?? "").trim().toLowerCase();
  if (demoRaw && demoRaw !== "true" && demoRaw !== "false") {
    throw new Error(`VITE_DEMO_CONTENT must be "true" or "false" (got "${demoRaw}").`);
  }
  if (platformMode === "production" && demoRaw === "true") {
    throw new Error("VITE_DEMO_CONTENT=true is not allowed with PLATFORM_MODE=production.");
  }
  const demoContent =
    platformMode !== "production" && (demoRaw ? demoRaw === "true" : command === "serve");

  // Production builds must point at the production media CDN, never the preview bucket.
  if (mode !== "test" && platformMode === "production") {
    const base = (env.VITE_MEDIA_BASE_URL ?? "").trim();
    let ok = false;
    try {
      const url = new URL(base);
      ok = url.protocol === "https:" && !PREVIEW_MEDIA_BUCKET_PATTERN.test(url.hostname);
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new Error(
        "PLATFORM_MODE=production needs VITE_MEDIA_BASE_URL set to the production media CDN (https, not the preview bucket).",
      );
    }
  }

  // Production claims must reach the API: without an https API base the Scan tab would have
  // nothing to claim against, so the build stops instead of shipping one that can't.
  if (mode !== "test" && platformMode === "production") {
    const api = (env.VITE_API_BASE_URL ?? "").trim();
    let ok = false;
    try {
      ok = new URL(api).protocol === "https:";
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new Error("PLATFORM_MODE=production needs VITE_API_BASE_URL set to the https API.");
    }
  }

  const csp = currentCspSources(env);
  let outputDir = path.join(APP_ROOT, "dist");

  return {
    define: {
      __PLATFORM_MODE__: JSON.stringify(platformMode),
      __DEMO_CONTENT__: JSON.stringify(demoContent),
      // Trimmed here so a blank DSN folds away and the Sentry chunk isn't emitted (src/errorTracking.ts).
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify((env.VITE_SENTRY_DSN ?? "").trim()),
    },
    plugins: [
      react(),
      {
        name: "current-netlify-routes",
        generateBundle() {
          this.emitFile({ type: "asset", fileName: "_redirects", source: rewrites });
        },
      },
      // The Scan tab's in-app QR camera, only after a tap (camera=(self); every other app keeps camera=()).
      createIndexabilityPlugin({ appName: "apps/current", permissionsPolicy: "camera=(self)" }),
      // After the indexability plugin, whose closeBundle writes dist/_headers first.
      createCspPlugin(csp),
      {
        name: "current-legacy-landing-headers",
        apply: "build",
        configResolved(config) {
          outputDir = path.resolve(config.root, config.build.outDir);
        },
        closeBundle() {
          if (!fs.existsSync(outputDir)) return;
          const paths = new Set(legacyPaths.map((p) => p.replace(/:code$/, "*")));
          for (const landing of paths) {
            fs.appendFileSync(
              path.join(outputDir, "_headers"),
              "\n" + landing + "\n  Referrer-Policy: no-referrer\n  Cache-Control: no-store\n",
            );
          }
        },
      },
      previewHeadersFromBuild(),
      // The latin cuts every screen paints with; the latin-ext files stay on demand.
      createFontPreloadPlugin({
        patterns: [
          /^oswald-latin-wght-normal-.*\.woff2$/,
          /^schibsted-grotesk-latin-wght-normal-.*\.woff2$/,
        ],
      }),
      originHintsPlugin(env),
      appPreloadPlugin(),
      {
        // Absolute URLs for the default "21+ · Enjoy responsibly" OG card.
        name: "current-site-url",
        transformIndexHtml: (html: string) => html.replaceAll("__SITE_URL__", siteUrl),
      },
    ],
    server: {
      port: 5175,
    },
  };
});
