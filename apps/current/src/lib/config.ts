/**
 * Build-time settings for Current Guam. Mirrors apps/ambros: the API base and media base come
 * from Vite env, and the platform mode from the build (`__PLATFORM_MODE__`).
 */

/** Public-read preview bucket (`poc-v1/*`). Production builds must set VITE_MEDIA_BASE_URL. */
export const PREVIEW_MEDIA_BASE_URL =
  "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";

/** Every Current Guam image lives under this prefix in the media bucket, never in the repo. */
export const CURRENT_MEDIA_PREFIX = "poc-v1/current-guam";

export const AMBROS_SITE_URL = "https://ambros.shimizu-technology.com";
export const HAFAGOLF_URL = "https://golf.shimizu-technology.com";
export const RESPONSIBILITY_URL = "https://www.responsibility.org/";

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function getPlatformMode(): string {
  const envMode = import.meta.env.VITE_PLATFORM_MODE;
  if (typeof envMode === "string" && envMode.trim()) return envMode.trim().toLowerCase();
  if (typeof __PLATFORM_MODE__ === "string" && __PLATFORM_MODE__.trim()) {
    return __PLATFORM_MODE__.trim().toLowerCase();
  }
  return "preview";
}

/** Demo controls (drop state, member view) exist only outside production. */
export function demoControlsEnabled(): boolean {
  return getPlatformMode() !== "production";
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return typeof configured === "string" ? trimSlash(configured) : "";
}

export function getMediaBaseUrl(): string {
  const configured = import.meta.env.VITE_MEDIA_BASE_URL;
  if (typeof configured === "string" && configured.trim()) return trimSlash(configured);
  return PREVIEW_MEDIA_BASE_URL;
}

/** `mediaUrl("merch/bl-trucker.webp")` → `<media base>/poc-v1/current-guam/merch/bl-trucker.webp`. */
export function mediaUrl(path: string, base: string = getMediaBaseUrl()): string {
  return `${trimSlash(base)}/${CURRENT_MEDIA_PREFIX}/${path.replace(/^\/+/, "")}`;
}

export function getTurnstileSiteKey(): string {
  const key = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  return typeof key === "string" ? key.trim() : "";
}

/** Preview links can open a state directly: `?drop=live|over|before` and `?as=member` (demo only). */
export function readDemoParams(search: string): {
  drop: "before" | "live" | "over" | null;
  member: boolean;
} {
  if (!demoControlsEnabled()) return { drop: null, member: false };
  const params = new URLSearchParams(search);
  const drop = params.get("drop");
  return {
    drop: drop === "before" || drop === "live" || drop === "over" ? drop : null,
    member: params.get("as") === "member",
  };
}
