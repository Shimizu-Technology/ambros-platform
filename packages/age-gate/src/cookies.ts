import { REMEMBER_ME_MAX_AGE_SECONDS, type AgeGateState } from "./types.js";

export interface BuildCookieOptions {
  cookieName: string;
  copyVersion: number;
  state: Exclude<AgeGateState, "pending">;
  rememberMe?: boolean;
  isSecure?: boolean;
}

export interface ClearCookieOptions {
  cookieName: string;
  isSecure?: boolean;
}

export interface RefreshFromServerVerifiedOptions {
  cookieName: string;
  copyVersion: number;
  payload: { age_verified?: unknown } | null | undefined;
  rememberMe?: boolean;
  doc?: Document;
  isSecure?: boolean;
}

export function getVerifiedCookieValue(copyVersion: number): string {
  return `v${copyVersion}.ok`;
}

export function getRestrictedCookieValue(copyVersion: number): string {
  return `v${copyVersion}.restricted`;
}

function safeDecodeURIComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function parseAgeGateCookie(
  cookieString: string,
  cookieName: string,
  copyVersion: number,
): AgeGateState {
  if (!cookieString) return "pending";

  const expectedOk = getVerifiedCookieValue(copyVersion);
  const expectedRestricted = getRestrictedCookieValue(copyVersion);

  const pairs = cookieString.split(";");
  for (const rawPair of pairs) {
    const trimmed = rawPair.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;

    const name = trimmed.slice(0, eqIndex).trim();
    if (name !== cookieName) continue;

    const value = safeDecodeURIComponent(trimmed.slice(eqIndex + 1).trim());
    if (value === null) return "pending";
    if (value === expectedOk) return "ok";
    if (value === expectedRestricted || value === "restricted") return "restricted";
    return "pending";
  }

  return "pending";
}

/**
 * Serializes a strictly host-only per-origin cookie (NEVER sets `Domain=`).
 * - Verified state is session-only by default; `rememberMe: true` adds `Max-Age=2592000`.
 * - Restricted state is ALWAYS session-only and NEVER stores DOB digits.
 */
export function buildAgeGateCookieHeader(options: BuildCookieOptions): string {
  const value =
    options.state === "ok"
      ? getVerifiedCookieValue(options.copyVersion)
      : getRestrictedCookieValue(options.copyVersion);

  const parts = [`${options.cookieName}=${value}`, "Path=/", "SameSite=Lax"];

  if (options.state === "ok" && options.rememberMe === true) {
    parts.push(`Max-Age=${REMEMBER_ME_MAX_AGE_SECONDS}`);
  }

  if (options.isSecure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

export function buildClearAgeGateCookieHeader(options: ClearCookieOptions): string {
  const parts = [`${options.cookieName}=`, "Path=/", "Max-Age=0", "SameSite=Lax"];
  if (options.isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function detectIsSecure(doc?: Document): boolean {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  const protocol = targetDoc?.location?.protocol;
  if (protocol) return protocol === "https:";
  if (typeof window !== "undefined" && window.location) {
    return window.location.protocol === "https:";
  }
  return false;
}

export function readAgeGateCookie(
  cookieName: string,
  copyVersion: number,
  doc?: Document,
): AgeGateState {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) return "pending";
  return parseAgeGateCookie(targetDoc.cookie, cookieName, copyVersion);
}

export function writeAgeGateCookie(
  options: Omit<BuildCookieOptions, "isSecure"> & { isSecure?: boolean; doc?: Document },
): string {
  const targetDoc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const isSecure = options.isSecure ?? detectIsSecure(targetDoc);
  const serialized = buildAgeGateCookieHeader({
    cookieName: options.cookieName,
    copyVersion: options.copyVersion,
    state: options.state,
    rememberMe: options.rememberMe,
    isSecure,
  });

  if (targetDoc) {
    targetDoc.cookie = serialized;
  }

  return serialized;
}

export function clearAgeGateCookie(options: ClearCookieOptions & { doc?: Document }): string {
  const targetDoc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const isSecure = options.isSecure ?? detectIsSecure(targetDoc);
  const serialized = buildClearAgeGateCookieHeader({
    cookieName: options.cookieName,
    isSecure,
  });

  if (targetDoc) {
    targetDoc.cookie = serialized;
  }

  return serialized;
}

/**
 * Current Guam PWA helper (co-signed Q5 R2):
 * Refreshes the client age-gate cookie ONLY when `/api/v1/rewards/me`
 * explicitly returns `age_verified: true`.
 */
export function refreshFromServerVerified(options: RefreshFromServerVerifiedOptions): boolean {
  if (!options.payload || options.payload.age_verified !== true) {
    return false;
  }

  const targetDoc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  writeAgeGateCookie({
    cookieName: options.cookieName,
    copyVersion: options.copyVersion,
    state: "ok",
    rememberMe: options.rememberMe ?? false,
    isSecure: options.isSecure,
    doc: targetDoc,
  });

  if (targetDoc?.documentElement) {
    targetDoc.documentElement.dataset.age = "ok";
    const appRoot = targetDoc.getElementById("app");
    if (appRoot) {
      appRoot.removeAttribute("inert");
    }
  }

  return true;
}
