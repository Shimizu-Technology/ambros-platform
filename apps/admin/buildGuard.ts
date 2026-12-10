// Imported by vite.config.ts; unit-tested in src/buildGuard.test.ts.
const PREVIEW_MEDIA_BUCKET_PATTERN = /ambros-media-preview/i;

/**
 * The build guards apps/current/vite.config.ts has, for the admin. PLATFORM_MODE is the single
 * source of truth: a VITE_PLATFORM_MODE that disagrees fails, and so does anything but "preview"
 * or "production" (a typo such as "prod" must not build). A production build must show older
 * Rewards photos from the production media CDN (VITE_CURRENT_MEDIA_BASE_URL, https), never the
 * preview bucket. Returns the platform mode.
 */
export function assertCurrentMediaBase(
  env: Record<string, string | undefined>,
  mode: string,
): "preview" | "production" {
  const pm = (env.PLATFORM_MODE ?? "").trim().toLowerCase();
  const vpm = (env.VITE_PLATFORM_MODE ?? "").trim().toLowerCase();
  if (pm && vpm && pm !== vpm) {
    throw new Error(
      `PLATFORM_MODE (${pm}) and VITE_PLATFORM_MODE (${vpm}) disagree. Set PLATFORM_MODE only.`,
    );
  }
  const platformMode = pm || vpm || "preview";
  if (platformMode !== "preview" && platformMode !== "production") {
    throw new Error(`PLATFORM_MODE must be "preview" or "production" (got "${platformMode}").`);
  }
  if (mode === "test" || platformMode !== "production") return platformMode;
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
  return platformMode;
}
