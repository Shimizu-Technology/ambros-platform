/**
 * 12-pack code claims. Everything the Scan screen needs about codes lives here, so p2.05 swaps
 * the claim to the live API by changing this one file: replace `createFixtureScanClient` in
 * `createScanClient` with a client that POSTs `{ code }` to `/api/v1/rewards/claims` with the
 * consumer Bearer token and passes the response through `claimResultFromResponse`.
 *
 * Codes (PR #54 contract): printed cards carry 28 Crockford base32 characters (0-9, A-Z without
 * I L O U), shown in 7 groups of 4 for typing (up to 34 characters with hyphens). Typed input may
 * use any case, spaces, line breaks or hyphens. The demo shutter makes 9-character codes.
 * A code is never logged, sent to analytics or written to storage.
 */
import type { ClaimFailure, ClaimResult, DataSource } from "./types";

export interface ScanClient {
  readonly source: DataSource;
  claim(code: string): Promise<ClaimResult>;
}

export const PRINTED_CODE_LENGTH = 28;
export const DEMO_CODE_LENGTH = 9;
/** 28 characters plus 6 hyphens, with a little room for stray spaces while typing. */
export const TYPED_CODE_MAX_LENGTH = 40;

const DEMO_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

/** Uppercase with spaces, line breaks and hyphens removed. */
export const normalizeClaimCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function isClaimCodeShaped(value: string): boolean {
  const code = normalizeClaimCode(value);
  return code.length === PRINTED_CODE_LENGTH || code.length === DEMO_CODE_LENGTH;
}

export function demoClaimCode(random: () => number = Math.random): string {
  let c = "";
  for (let i = 0; i < DEMO_CODE_LENGTH; i += 1) {
    c += DEMO_ALPHABET[Math.floor(random() * DEMO_ALPHABET.length)];
  }
  return `${c.slice(0, 3)}-${c.slice(3, 6)}-${c.slice(6)}`;
}

const FAILURE_BY_STATUS: Record<number, ClaimFailure> = {
  401: "signed_out",
  404: "not_found",
  409: "claimed_by_other",
  410: "expired",
  429: "rate_limited",
};

/** Maps a `/api/v1/rewards/claims` response (status + JSON body) to a ClaimResult. */
export function claimResultFromResponse(status: number, body: unknown): ClaimResult {
  if (status === 200 && body && typeof body === "object") {
    const b = body as { points_earned?: unknown; balance?: unknown; replayed?: unknown };
    return {
      ok: true,
      points: typeof b.points_earned === "number" ? b.points_earned : 0,
      balance: typeof b.balance === "number" ? b.balance : null,
      replayed: b.replayed === true,
    };
  }
  return { ok: false, reason: FAILURE_BY_STATUS[status] ?? "network" };
}

/** Demo claims: each new code is worth 10 points; the same code again replays with 0. */
export function createFixtureScanClient(): ScanClient {
  const used = new Set<string>();
  return {
    source: "demo",
    async claim(raw) {
      if (!isClaimCodeShaped(raw)) return { ok: false, reason: "format" };
      const code = normalizeClaimCode(raw);
      if (used.has(code)) return { ok: true, points: 0, balance: null, replayed: true };
      used.add(code);
      return { ok: true, points: 10, balance: null, replayed: false };
    },
  };
}

export function createScanClient(): ScanClient {
  return createFixtureScanClient();
}
