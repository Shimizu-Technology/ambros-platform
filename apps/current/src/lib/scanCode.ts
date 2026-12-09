/**
 * The printed QR's short link (`GET /s/{CODE}` on the API, PR #54) redirects to
 * `/scan#code={CODE}`. `captureScanCodeFromUrl` runs in main.tsx before React or anything else:
 * it reads the code from `#code=` (or from an in-app `/s/:code` path), keeps it in memory only,
 * and strips it from the address bar with `history.replaceState` so it never reaches history,
 * a referrer, analytics or a screenshot of the URL.
 *
 * The code stays here (module memory, never storage) until a member claims it, so a visitor who
 * closes Join, wanders to another tab, then joins or signs in still gets the points.
 */
let pendingCode: string | null = null;

const SHORT_LINK_PATH = /^\/s\/([^/?#]+)\/?$/;

export function captureScanCodeFromUrl(
  loc: Pick<Location, "pathname" | "hash"> = window.location,
  history: Pick<History, "replaceState"> = window.history,
): string | null {
  let code: string | null = null;
  if ((loc.pathname === "/scan" || loc.pathname === "/scan/") && loc.hash.startsWith("#code=")) {
    code = loc.hash.slice("#code=".length);
  } else {
    const match = loc.pathname.match(SHORT_LINK_PATH);
    if (match?.[1]) code = match[1];
  }
  if (code === null) return null;
  history.replaceState(null, "", "/scan");
  try {
    code = decodeURIComponent(code);
  } catch {
    // A malformed escape stays as typed; the claim reports it as not found.
  }
  pendingCode = code.trim() || null;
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
