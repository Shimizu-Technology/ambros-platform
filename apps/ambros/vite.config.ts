import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { AMBROS_AGE_GATE_CONFIG } from "@ambros/age-gate";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createAgeGatePlugin } from "../../scripts/vite-age-gate-plugin.mjs";

// The prerendered, no-JS and reduced-motion hero is the settled Harmon photo. It lives in the
// public media bucket (never in git); production points VITE_MEDIA_BASE_URL at its own CDN.
const DEFAULT_MEDIA_BASE_URL = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";
const HERO_PHOTO_OBJECT_KEY = "poc-v1/ambros-archive/ambros-front.jpg";

function settledHeroPhotoPlugin(): Plugin {
  const base = (process.env.VITE_MEDIA_BASE_URL || DEFAULT_MEDIA_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
  const url = `${base}/${HERO_PHOTO_OBJECT_KEY}`;
  if (!/^https:\/\//i.test(url)) {
    throw new Error(`VITE_MEDIA_BASE_URL must be an https:// URL (got ${base}).`);
  }
  return {
    name: "ambros-settled-hero-photo",
    transformIndexHtml(html) {
      return html.replaceAll("%AMBROS_HERO_PHOTO_URL%", url.replace(/"/g, "%22"));
    },
  };
}

export default defineConfig({
  define: {
    __PLATFORM_MODE__: JSON.stringify(
      process.env.PLATFORM_MODE || process.env.VITE_PLATFORM_MODE || "preview",
    ),
  },
  plugins: [
    react(),
    settledHeroPhotoPlugin(),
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
          body: "Ambros Inc. regulated 21+ domestic, imported, and craft malt beverage portfolio across Guam and Oceania.",
          subtitle: "You must be 21 or older to view regulated alcohol brands.",
          ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
          ogDescription: "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
          ogImage: "/og-21-plus.png",
        },
        {
          path: "brands/wine",
          title: "Wine & Champagne · Ambros Inc.",
          heading: "Wine & Champagne",
          body: "Ambros Inc. regulated 21+ table, sparkling, and estate wine portfolio across Guam and Oceania.",
          subtitle: "You must be 21 or older to view regulated alcohol brands.",
          ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
          ogDescription: "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
          ogImage: "/og-21-plus.png",
        },
        {
          path: "brands/liquor",
          title: "Spirits & Liquor · Ambros Inc.",
          heading: "Spirits & Liquor",
          body: "Ambros Inc. regulated 21+ distilled spirits and liqueurs portfolio across Guam and Oceania.",
          subtitle: "You must be 21 or older to view regulated alcohol brands.",
          ogTitle: "Ambros Inc. · 21+ · Enjoy Responsibly",
          ogDescription: "21+ · Enjoy responsibly. Portfolio details intended for adults 21+ only.",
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
});
