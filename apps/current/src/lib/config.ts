/**
 * Build-time settings for Current Guam. Mirrors apps/ambros: the API base and media base come
 * from Vite env, and the platform mode from the build (`__PLATFORM_MODE__`).
 */

/** Public-read preview bucket (`poc-v1/*`). Production builds must set VITE_MEDIA_BASE_URL. */
export const PREVIEW_MEDIA_BASE_URL =
  "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";

/** Every Current Guam image lives under this prefix in the media bucket, never in the repo. */
export const CURRENT_MEDIA_PREFIX = "poc-v1/current-guam";

/** The header's logo: black on white, and white over the Drop's photo. Every page shows one. */
export const LOGO_BLACK = "brand/current-logo-blk.png";
export const LOGO_WHITE = "brand/current-logo-wht.png";

export const HAFAGOLF_URL = "https://golf.shimizu-technology.com";
export const RESPONSIBILITY_URL = "https://www.responsibility.org/";

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/**
 * The platform mode is fixed at build time (`__PLATFORM_MODE__`, from PLATFORM_MODE in
 * vite.config.ts). It is the single source of truth: nothing reads VITE_PLATFORM_MODE at runtime.
 * Demo content and controls are a separate switch, `__DEMO_CONTENT__`, written as
 * `__DEMO_CONTENT__ ? … : null` at each use site so the preview and production builds compile
 * them out (checked by scripts/check-current-preview.mjs and check-current-production.mjs).
 */
export function getPlatformMode(): string {
  return typeof __PLATFORM_MODE__ === "string" && __PLATFORM_MODE__.trim()
    ? __PLATFORM_MODE__.trim().toLowerCase()
    : "preview";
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

/** Demo-content builds can open a state directly: `?drop=live|over|before` and `?as=member`. */
export function readDemoParams(search: string): {
  drop: "before" | "live" | "over" | null;
  member: boolean;
} {
  if (!__DEMO_CONTENT__) return { drop: null, member: false };
  const params = new URLSearchParams(search);
  const drop = params.get("drop");
  return {
    drop: drop === "before" || drop === "live" || drop === "over" ? drop : null,
    member: params.get("as") === "member",
  };
}
