// The script loading matches apps/current/src/lib/turnstile.ts (keep the two in step): a script that
// failed or hung is asked for again. Current's form also listens for the interactive callbacks.
export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  action: "inquiry" | "job_application";
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  /** The check now needs the person to act (tick its box). */
  "before-interactive-callback"?: () => void;
  /** They've acted; the check carries on by itself. */
  "after-interactive-callback"?: () => void;
  /** They didn't act in time. */
  "timeout-callback"?: () => void;
  "refresh-timeout"?: "auto" | "manual" | "never";
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset?: (widgetId?: string) => void;
  remove?: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

interface Load {
  promise: Promise<TurnstileApi | null>;
  resolve: (api: TurnstileApi | null) => void;
}
let pending: Load | null = null;
let requests = 0;

export function getTurnstileApi(): TurnstileApi | null {
  if (typeof window === "undefined") return null;
  const api = window.turnstile;
  return api && typeof api.render === "function" ? api : null;
}

/**
 * The script's address: Cloudflare's exact host and path, as it requires. Chromium joins a second
 * request for the same address to the one that hung, so each later request also names its own
 * `onload` function, a setting api.js documents. The function only takes itself off `window` when
 * api.js calls it; `drop` does that for a script that failed, which never will.
 */
function scriptRequest(): { url: string; drop: () => void } {
  requests += 1;
  if (requests === 1) return { url: TURNSTILE_SCRIPT_URL, drop: () => undefined };
  const name = `ambrosTurnstileLoad${requests}`;
  const callbacks = window as unknown as Record<string, unknown>;
  const drop = () => {
    delete callbacks[name];
  };
  callbacks[name] = drop;
  return { url: `${TURNSTILE_SCRIPT_URL}&onload=${name}`, drop };
}

export function loadTurnstileScript(): Promise<TurnstileApi | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  const existingApi = getTurnstileApi();
  if (existingApi) {
    return Promise.resolve(existingApi);
  }

  if (pending) {
    return pending.promise;
  }

  let resolve: Load["resolve"] = () => undefined;
  const promise = new Promise<TurnstileApi | null>((done) => (resolve = done));
  const load: Load = { promise, resolve };
  pending = load;

  const request = scriptRequest();
  const finish = () => {
    const api = getTurnstileApi();
    if (!api) request.drop();
    load.resolve(api);
    // An older request that turns up late serves the newer one waiting too.
    if (api) pending?.resolve(api);
    if (api || pending === load) forgetTurnstileScript();
  };
  const script = document.createElement("script");
  script.src = request.url;
  script.async = true;
  script.defer = true;
  script.addEventListener("load", finish, { once: true });
  script.addEventListener("error", finish, { once: true });
  document.head.appendChild(script);

  return promise;
}

/**
 * Lets the next load ask for the script again. A script that failed or hung is taken off the page;
 * one that loaded stays.
 */
export function forgetTurnstileScript(): void {
  pending = null;
  if (typeof document === "undefined" || getTurnstileApi()) return;
  document
    .querySelectorAll('script[src*="challenges.cloudflare.com/turnstile"]')
    .forEach((script) => script.remove());
}

/** Draws the widget, unless `isCurrent` says the wait for the script outlived its use (null). */
export async function renderTurnstileWidget(
  container: HTMLElement,
  options: TurnstileRenderOptions,
  isCurrent: () => boolean,
): Promise<string | null> {
  const api = await loadTurnstileScript();
  if (!isCurrent()) return null;
  if (!api) {
    throw new Error("Failed to load Cloudflare Turnstile verification script.");
  }
  return api.render(container, options);
}

export function resetTurnstileWidget(widgetId: string | null | undefined): void {
  const api = getTurnstileApi();
  if (!api?.reset || !widgetId) return;
  try {
    api.reset(widgetId);
  } catch {
    // Ignore widget reset errors if widget was unmounted
  }
}

export function removeTurnstileWidget(widgetId: string | null | undefined): void {
  const api = getTurnstileApi();
  if (!api?.remove || !widgetId) return;
  try {
    api.remove(widgetId);
  } catch {
    // Ignore widget removal errors if already torn down
  }
}
