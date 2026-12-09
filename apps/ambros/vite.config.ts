import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { AMBROS_AGE_GATE_CONFIG } from "@ambros/age-gate";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createAgeGatePlugin } from "../../scripts/vite-age-gate-plugin.mjs";
import {
  renderAppShellMain,
  renderPrerenderHero,
  resolvePrerenderHeroCopy,
  resolvePrerenderHeroPhoto,
} from "./src/lib/heroPrerender";
import { DIVISION_LOCKOUT_LINKS } from "./src/lib/ageGateLinks";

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
      createIndexabilityPlugin({ appName: "apps/ambros" }),
      createAgeGatePlugin({
        config: AMBROS_AGE_GATE_CONFIG,
        gateIndexHtml: false,
        gatedRoutes: [
          {
            path: "brands/beer",
            title: "Beer & Malt Beverages · Ambros Inc.",
            heading: "Beer & Malt Beverages",
            body: "Ambros Inc. regulated 21+ domestic, imported, and craft malt beverage portfolio in Guam, Saipan, Palau and American Samoa.",
            subtitle: "You must be 21 or older to view regulated alcohol brands.",
            lockoutLinks: DIVISION_LOCKOUT_LINKS,
            ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
            ogDescription:
              "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
            ogImage: "/og-21-plus.png",
          },
          {
            path: "brands/wine",
            title: "Wine & Champagne · Ambros Inc.",
            heading: "Wine & Champagne",
            body: "Ambros Inc. regulated 21+ table, sparkling, and estate wine portfolio in Guam, Saipan, Palau and American Samoa.",
            subtitle: "You must be 21 or older to view regulated alcohol brands.",
            lockoutLinks: DIVISION_LOCKOUT_LINKS,
            ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
            ogDescription:
              "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
            ogImage: "/og-21-plus.png",
          },
          {
            path: "brands/liquor",
            title: "Spirits & Liquor · Ambros Inc.",
            heading: "Spirits & Liquor",
            body: "Ambros Inc. regulated 21+ distilled spirits and liqueurs portfolio in Guam, Saipan, Palau and American Samoa.",
            subtitle: "You must be 21 or older to view regulated alcohol brands.",
            lockoutLinks: DIVISION_LOCKOUT_LINKS,
            ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
            ogDescription:
              "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
            ogImage: "/og-21-plus.png",
          },
          {
            path: "brands/tobacco",
            title: "Tobacco Division (Corporate 21+) · Ambros Inc.",
            heading: "Tobacco Division",
            body: "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6).",
            subtitle:
              "You must be 21 or older to view Ambros Inc. corporate tobacco manufacturer listings.",
            ogTitle: "Tobacco Division (Corporate 21+) · Ambros Inc.",
            ogDescription:
              "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). 21+ only.",
            ogImage: null,
          },
        ],
        cspExtraSources: {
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
