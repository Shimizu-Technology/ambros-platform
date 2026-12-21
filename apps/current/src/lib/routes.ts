import { legacyPaths } from "./legacyPatterns";

/** Vite writes a Netlify rewrite for each of these SPA routes. Files still win. */
export const PUBLIC_PATHS = [
  "/",
  "/promos/:slug",
  "/events",
  "/events/:slug",
  "/terms",
  "/privacy",
  "/rules",
] as const;
export const REWARDS_PATHS = [
  "/join",
  "/scan",
  "/s/:code",
  "/rewards",
  "/rewards/preferences",
  "/rewards/shop",
  "/rewards/shop/:category",
  "/rewards/items/:id",
  "/items/:id",
  "/member",
  "/member/preferences",
] as const;

export const APP_PATHS = [...new Set([...PUBLIC_PATHS, ...REWARDS_PATHS, ...legacyPaths])];
export const rewrites = APP_PATHS.map((path) => `${path} /index.html 200\n`).join("");
