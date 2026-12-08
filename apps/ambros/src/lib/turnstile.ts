export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset?: (widgetId?: string) => void;
  remove?: (widgetId: string) => void;
}

type TurnstileWindow = Window & {
  turnstile?: TurnstileApi;
};

let pendingLoad: Promise<TurnstileApi> | null = null;

function getWindowTurnstile(): TurnstileApi | null {
  if (typeof window === "undefined") return null;
  const api = (window as TurnstileWindow).turnstile;
  return api && typeof api.render === "function" ? api : null;
}

export function loadTurnstileScript(): Promise<TurnstileApi> {
  const existingApi = getWindowTurnstile();
  if (existingApi) {
    return Promise.resolve(existingApi);
  }

  if (typeof document === "undefined") {
    return Promise.reject(new Error("Turnstile requires a browser document."));
  }

  if (pendingLoad) {
    return pendingLoad;
  }

  pendingLoad = new Promise<TurnstileApi>((resolve, reject) => {
    const settleFromWindow = () => {
      const api = getWindowTurnstile();
      pendingLoad = null;
      if (api) {
        resolve(api);
      } else {
        reject(new Error("Cloudflare Turnstile script loaded without exposing window.turnstile."));
      }
    };

    const fail = () => {
      pendingLoad = null;
      reject(new Error("Failed to load Cloudflare Turnstile verification script."));
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_URL}"]`,
    );

    if (existingScript) {
      if (getWindowTurnstile()) {
        settleFromWindow();
        return;
      }
      existingScript.addEventListener("load", settleFromWindow, { once: true });
      existingScript.addEventListener("error", fail, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", settleFromWindow, { once: true });
    script.addEventListener("error", fail, { once: true });
    document.head.appendChild(script);
  });

  return pendingLoad;
}

export async function renderTurnstileWidget(
  container: HTMLElement,
  options: TurnstileRenderOptions,
): Promise<string> {
  const api = await loadTurnstileScript();
  return api.render(container, options);
}

export function resetTurnstileWidget(widgetId: string | null | undefined): void {
  if (!widgetId) return;
  const api = getWindowTurnstile();
  api?.reset?.(widgetId);
}

export function removeTurnstileWidget(widgetId: string | null | undefined): void {
  if (!widgetId) return;
  const api = getWindowTurnstile();
  api?.remove?.(widgetId);
}
