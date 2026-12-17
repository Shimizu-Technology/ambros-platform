/**
 * The public feeds AppState reads on every page load. The built HTML asks for them (vite.config.ts),
 * so the answers are on their way while the app's code downloads, and the clients take those answers
 * instead of asking again. Only the addresses are in the HTML: what they say always comes from the
 * API. The browser matches the two only when the fetch uses `STARTUP_CREDENTIALS`, the mode of a
 * `crossorigin` preload, and sets no `Accept`: the API's answers vary on it, and Safari compares it.
 * They're JSON either way. The API is another origin, so no cookie is sent, as with "omit".
 */
export const PROMOTIONS_FEED = "/api/v1/public/promotions";
export const CATALOG_FEED = "/api/v1/public/rewards_catalog";
export const EVENTS_FEED = "/api/v1/public/current_events";

export const STARTUP_FEEDS = [PROMOTIONS_FEED, CATALOG_FEED, EVENTS_FEED];
export const STARTUP_CREDENTIALS: RequestCredentials = "same-origin";
