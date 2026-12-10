import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;

/**
 * The same guard apps/current/vite.config.ts has: a PLATFORM_MODE=production build must show
 * older Rewards photos from the production media CDN (VITE_CURRENT_MEDIA_BASE_URL, https), never
 * from the preview bucket. Other builds (preview, local, tests) need nothing.
 */
export function assertCurrentMediaBase(env: Record<string, string | undefined>, mode: string) {
  const platformMode = (env.PLATFORM_MODE ?? "").trim().toLowerCase();
  if (mode === "test" || platformMode !== "production") return;
  let ok = false;
  try {
    const url = new URL((env.VITE_CURRENT_MEDIA_BASE_URL ?? "").trim());
    ok = url.protocol === "https:" && !PREVIEW_MEDIA_BUCKET_PATTERN.test(url.hostname);
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(
      "PLATFORM_MODE=production needs VITE_CURRENT_MEDIA_BASE_URL set to the production media CDN (https, not the preview bucket).",
    );
  }
}

export default defineConfig(({ mode }) => {
  assertCurrentMediaBase({ ...loadEnv(mode, APP_ROOT, ""), ...process.env }, mode);
  return {
    plugins: [
      react(),
      tailwindcss(),
      createIndexabilityPlugin({ appName: "apps/admin", forceNoIndex: true }),
    ],
    server: {
      port: 5174,
    },
  };
});
