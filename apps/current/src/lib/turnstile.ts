// Ported from apps/ambros/src/lib/turnstile.ts. Only this one can ask for the script again after it
// failed or hung, and tells the form when the check needs the person.
export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  /** The check now needs the person to act (tick its box). */
  "before-interactive-callback"?: () => void;
  /** They've acted; the check carries on by itself. */
  "after-interactive-callback"?: () => void;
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

let pendingLoad: Promise<TurnstileApi | null> | null = null;

export function getTurnstileApi(): TurnstileApi | null {
  if (typeof window === "undefined") return null;
  const api = window.turnstile;
  return api && typeof api.render === "function" ? api : null;
}

export function loadTurnstileScript(): Promise<TurnstileApi | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  const existingApi = getTurnstileApi();
  if (existingApi) {
    return Promise.resolve(existingApi);
  }

  if (pendingLoad) {
    return pendingLoad;
  }

  const load = new Promise<TurnstileApi | null>((resolve) => {
    const finish = () => {
      if (pendingLoad === load) forgetTurnstileScript();
      resolve(getTurnstileApi());
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_URL}"], script[src*="challenges.cloudflare.com/turnstile"]`,
    );

    if (existingScript) {
      existingScript.addEventListener("load", finish, { once: true });
      existingScript.addEventListener("error", finish, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", finish, { once: true });
    document.head.appendChild(script);
  });
  pendingLoad = load;

  return load;
}

/**
 * Lets the next load ask for the script again. A script that failed or hung never reports again,
 * so it's taken off the page; one that loaded stays.
 */
export function forgetTurnstileScript(): void {
  pendingLoad = null;
  if (typeof document === "undefined" || getTurnstileApi()) return;
  document
    .querySelectorAll('script[src*="challenges.cloudflare.com/turnstile"]')
    .forEach((script) => script.remove());
}

export async function renderTurnstileWidget(
  container: HTMLElement,
  options: TurnstileRenderOptions,
): Promise<string> {
  const api = await loadTurnstileScript();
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
