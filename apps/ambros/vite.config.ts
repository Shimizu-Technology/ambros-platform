import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createCspPlugin } from "../../scripts/vite-csp-plugin.mjs";
import { createFontPreloadPlugin } from "../../scripts/vite-font-preload-plugin.mjs";
import {
  renderAppShellMain,
  renderPrerenderHero,
  resolvePrerenderHeroCopy,
  resolvePrerenderHeroPhoto,
} from "./src/lib/heroPrerender";

const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;
const PRERENDER_HERO_MARKER = "<!--AMBROS_PRERENDER_HERO-->";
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
 * Prerenders the settled hero from the public site-settings payload (fail closed: no
 * fetch, an unsafe target or a foreign host gives the empty hero frame), and writes
 * app-shell.html for un-prerendered inner routes so they never paint the homepage hero.
 */
function prerenderHeroPlugin(env: BuildEnv, platformMode: string): Plugin {
  let payloadPromise: Promise<unknown> | null = null;
  let outDir = "dist";
  return {
    name: "ambros-prerender-hero",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    async transformIndexHtml(html) {
      if (!html.includes(PRERENDER_HERO_MARKER)) return html;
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
      fs.writeFileSync(path.join(outDir, "app-shell.html"), shell, "utf8");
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

  return {
    define: {
      __PLATFORM_MODE__: JSON.stringify(platformMode),
    },
    plugins: [
      react(),
      prerenderHeroPlugin(env, platformMode),
      tailwindcss(),
      // Every page sets headings in Fraunces and labels in Oswald; the italic cut stays lazy.
      createFontPreloadPlugin({
        patterns: [/^fraunces-latin-opsz-normal-.*\.woff2$/, /^oswald-latin-500-normal-.*\.woff2$/],
      }),
      createIndexabilityPlugin({ appName: "apps/ambros" }),
      // Spec v8 §4.0: no age gate on Ambros, so no gated route shells and no gate scripts.
      // The CSP still blocks inline script: script-src lists only exact build hashes.
      createCspPlugin({
        extraSources: {
          "script-src": ["https://challenges.cloudflare.com"],
          "frame-src": ["'self'", "https://challenges.cloudflare.com"],
          "connect-src": ["https://challenges.cloudflare.com"],
        },
      }),
    ],
    server: {
      port: 5173,
    },
  };
});
