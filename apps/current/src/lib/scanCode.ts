import { legacyScan, type Landing } from "./legacyCode";

/**
 * The printed QR's short link (`GET /s/{CODE}` on the API, PR #54) redirects to
 * `/scan#code={CODE}`. `captureScanCodeFromUrl` runs in main.tsx before React or anything else:
 * it reads the code from `?code=`, `#code=` (or from an in-app `/s/:code` path), keeps it in memory only,
 * and strips it from the address bar with `history.replaceState` so it never reaches history,
 * a referrer, analytics or a screenshot of the URL.
 *
 * The code stays here (module memory, never storage) until a member claims it, so a visitor who
 * closes Join, wanders to another tab, then joins or signs in still gets the points.
 */
let pendingCode: string | null = null;

const SHORT_LINK_PATH = /^\/s\/([^/?#]+)\/?$/;

type ScanLocation = Landing;

export function scanCodeFromUrl(loc: ScanLocation): string | null {
  const legacy = legacyScan(loc);
  if (legacy !== null) return legacy;
  const scan = loc.pathname === "/scan" || loc.pathname === "/scan/";
  if (scan && !loc.hash.startsWith("#code="))
    return new URLSearchParams(loc.search).get("code")?.trim() ?? null;
  const raw = scan ? loc.hash.slice("#code=".length) : loc.pathname.match(SHORT_LINK_PATH)?.[1];
  if (raw === undefined) return null;
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function captureScanCodeFromUrl(
  loc: ScanLocation = window.location,
  history: Pick<History, "replaceState"> = window.history,
): string | null {
  const code = scanCodeFromUrl(loc);
  if (code === null) return null;
  history.replaceState(null, "", "/scan");
  pendingCode = code || null;
  return pendingCode;
}

/** The code waiting to be claimed, left in place (a visitor's code waits for Join). */
export function peekPendingScanCode(): string | null {
  return pendingCode;
}

/** Hands the captured code to the claim once, then forgets it. */
export function takePendingScanCode(): string | null {
  const code = pendingCode;
  pendingCode = null;
  return code;
}

/** Test seam. */
export function setPendingScanCode(code: string | null) {
  pendingCode = code;
}
