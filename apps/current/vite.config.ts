import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;

// Spec v9 §4.0b: Current Guam has no site-wide age gate. Browsing is open on every route and the
// 21+ check happens once, on the server, at Rewards Join. No gate plugin, no gate scripts.
export default defineConfig(({ mode }) => {
  const env: Record<string, string | undefined> = {
    ...loadEnv(mode, APP_ROOT, ""),
    ...process.env,
  };
  const siteUrl = (env.SITE_URL || "https://current.shimizu-technology.com")
    .trim()
    .replace(/\/+$/, "");
  const platformMode = (env.PLATFORM_MODE || env.VITE_PLATFORM_MODE || "preview")
    .trim()
    .toLowerCase();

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

  return {
    define: {
      __PLATFORM_MODE__: JSON.stringify(platformMode),
    },
    plugins: [
      react(),
      createIndexabilityPlugin({ appName: "apps/current" }),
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
