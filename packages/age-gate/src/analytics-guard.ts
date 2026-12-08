import { readAgeGateCookie } from "./cookies.js";
import { AGE_GATE_PASSED_EVENT } from "./types.js";

export interface AnalyticsGuardOptions {
  cookieName: string;
  copyVersion: number;
  doc?: Document;
  win?: Window;
}

export function isAgeVerified(cookieName: string, copyVersion: number, doc?: Document): boolean {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (targetDoc?.documentElement?.dataset.age === "ok") {
    return true;
  }
  return readAgeGateCookie(cookieName, copyVersion, targetDoc) === "ok";
}

/**
 * Registers a callback that fires ONLY after the visitor has passed the 21+ gate.
 * Prevents analytics, pixels, or session replay from firing before verification.
 */
export function onAgeGatePassed(callback: () => void, options: AnalyticsGuardOptions): () => void {
  const targetDoc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const targetWin = options.win ?? (typeof window !== "undefined" ? window : undefined);

  if (isAgeVerified(options.cookieName, options.copyVersion, targetDoc)) {
    callback();
    return () => {};
  }

  if (!targetWin) {
    return () => {};
  }

  let fired = false;
  const listener = () => {
    if (fired) return;
    fired = true;
    targetWin.removeEventListener(AGE_GATE_PASSED_EVENT, listener);
    callback();
  };

  targetWin.addEventListener(AGE_GATE_PASSED_EVENT, listener);

  return () => {
    targetWin.removeEventListener(AGE_GATE_PASSED_EVENT, listener);
  };
}
