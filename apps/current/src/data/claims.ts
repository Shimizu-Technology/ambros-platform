/**
 * 12-pack code claims. Everything the Scan screen needs about codes lives here. The live client
 * POSTs `{ code }` to `/api/v1/rewards/claims` with the consumer Bearer token, refreshes the
 * session once on a 401 and retries, and maps the response through `claimResultFromResponse`.
 * Without an API base (local dev with no API), and for the preview's demo member, claims use the
 * fixture client instead.
 *
 * Codes (PR #54 contract): printed cards carry 28 Crockford base32 characters (0-9, A-Z without
 * I L O U), shown in 7 groups of 4 for typing (up to 34 characters with hyphens). Typed input may
 * use any case, spaces, line breaks or hyphens. The demo shutter makes 9-character codes.
 * Only a pending scan survives a reload during Join. Codes never go to logs or analytics.
 */
import { bareLegacyCode, legacyPayload } from "../lib/legacyCode";
import { getApiBaseUrl } from "../lib/config";
import { createRewardsApi, RewardsApiError, tokenStore, type RewardsApi } from "../lib/rewardsApi";
import type { ClaimFailure, ClaimResult, DataSource } from "./types";

export interface ScanClient {
  readonly source: DataSource;
  /** Which implementation this is. The production build check asserts the fixture's is absent. */
  readonly label: string;
  /** Codes this client can claim: printed cards only (live), or printed and demo (fixture). */
  accepts(code: string): boolean;
  claim(code: string): Promise<ClaimResult>;
}

export const PRINTED_CODE_LENGTH = 28;
export const DEMO_CODE_LENGTH = 9;
/** Legacy formats can be longer than the grouped native code. */
export const TYPED_CODE_MAX_LENGTH = 128;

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

const isPrintedCode = (value: string) => normalizeClaimCode(value).length === PRINTED_CODE_LENGTH;
const acceptsTypedCode = (raw: string) => Boolean(bareLegacyCode(raw.trim())) || isPrintedCode(raw);

/**
 * Maps a `/api/v1/rewards/claims` response (status + JSON body) to a ClaimResult. A 200 must be
 * an object with numeric `points_earned` and `balance`; anything else is treated as a network
 * failure, never as a "+0" success. A 410 is `void` for a withdrawn batch, else `expired`.
 */
export function claimResultFromResponse(status: number, body: unknown): ClaimResult {
  const b =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { points_earned?: unknown; balance?: unknown; replayed?: unknown; code?: unknown })
      : null;
  if (status === 200) {
    if (!b || typeof b.points_earned !== "number" || typeof b.balance !== "number") {
      return { ok: false, reason: "network" };
    }
    return { ok: true, points: b.points_earned, balance: b.balance, replayed: b.replayed === true };
  }
  if (status === 503 && b?.code === "rewards_closed")
    return { ok: false, reason: "rewards_closed" };
  if (status === 404 && b?.code === "legacy_unavailable")
    return { ok: false, reason: "legacy_unavailable" };
  if (status === 410 && b?.code === "qr_code_void") return { ok: false, reason: "void" };
  return { ok: false, reason: FAILURE_BY_STATUS[status] ?? "network" };
}

/** Demo claims: each new code is worth 10 points; the same code again replays with 0. */
export function createFixtureScanClient(): ScanClient {
  const used = new Set<string>();
  return {
    source: "demo",
    label: "fixture-scan-client",
    accepts: isClaimCodeShaped,
    async claim(raw) {
      if (!isClaimCodeShaped(raw)) return { ok: false, reason: "format" };
      const code = normalizeClaimCode(raw);
      if (used.has(code)) return { ok: true, points: 0, balance: null, replayed: true };
      used.add(code);
      return { ok: true, points: 10, balance: null, replayed: false };
    },
  };
}

export interface LiveScanDeps {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  /**
   * Where the in-memory consumer access token lives (`tokenStore` in the app). `session` changes
   * on sign-in, sign-out and session end, never on a refresh, so a claim can tell when its
   * session is gone.
   */
  tokens: { readonly access: string | null; readonly session: number; clear(): void };
  /** The Rewards API's shared, single-flight token refresh. */
  refresh: RewardsApi["refresh"];
}

/**
 * The live claim. The code travels only in the JSON body: never in the URL, a header,
 * a log or analytics. A 401 triggers at most one refresh per claim and one retry; if the session
 * has ended, both tokens are cleared and the result is `signed_out`, and the Scan screen keeps
 * the code and asks the member to sign in again.
 *
 * A claim belongs to the session it started in. If that session is gone by the time a 401
 * answers (signed out, or another member signed in on this tab), the claim is `stale`: no
 * refresh, no retry under the new session's token, and no clearing of the new session's tokens.
 */
export function createLiveScanClient({
  baseUrl,
  fetchImpl = (...args) => fetch(...args),
  tokens,
  refresh,
}: LiveScanDeps): ScanClient {
  const url = `${baseUrl}/api/v1/rewards/claims`;

  /** Posts the claim; `sentWith` is the access token it carried. */
  async function post(
    code: string,
    legacy: boolean,
  ): Promise<{ status: number; body: unknown; sentWith: string | null }> {
    const sentWith = tokens.access;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(sentWith ? { Authorization: `Bearer ${sentWith}` } : {}),
      },
      body: JSON.stringify(legacy ? { code, source: "legacy" } : { code }),
      credentials: "omit",
      cache: "no-store",
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, body, sentWith };
  }

  return {
    source: "live",
    label: "live-scan-client",
    accepts: acceptsTypedCode,
    async claim(raw) {
      const legacy = legacyPayload(bareLegacyCode(raw.trim()) ?? raw);
      if (legacy === "") return { ok: false, reason: "not_found" };
      if (legacy === null && !isPrintedCode(raw)) return { ok: false, reason: "format" };
      const code = legacy ?? normalizeClaimCode(raw);
      // The session this claim belongs to. Token rotations (refreshes) don't change it.
      const session = tokens.session;
      const ours = () => tokens.session === session;
      const stale: ClaimResult = { ok: false, reason: "stale" };
      const ended: ClaimResult = { ok: false, reason: "signed_out" };
      const signedOut = (): ClaimResult => {
        if (!ours()) return stale;
        tokens.clear();
        return ended;
      };
      let refreshed = false;
      /**
       * The one refresh this claim may make (shared with any refresh already in flight for the
       * session). `ended`: the session is over and its tokens are cleared. `stale`: the session
       * changed.
       */
      const renew = async (): Promise<"ok" | "ended" | "stale"> => {
        refreshed = true;
        const outcome = await refresh();
        if (outcome === "renewed") return "ok";
        return outcome === "ended" ? "ended" : "stale";
      };
      // Every post checks the session first: `post` sends whatever access token is in memory,
      // which after a switch would be the next member's.
      const postIfOurs = async () => (ours() ? post(code, legacy !== null) : null);
      const attempt = async (): Promise<ClaimResult> => {
        if (!tokens.access) {
          const r = await renew();
          if (r === "stale") return stale;
          if (r === "ended") return ended;
        }
        let res = await postIfOurs();
        if (!res) return stale;
        if (res.status === 401) {
          // The member signed out, or someone else signed in, while this request was out.
          if (!ours()) return stale;
          // Another claim in this session already refreshed: retry with the rotated token
          // instead of refreshing again.
          const rotatedMeanwhile = tokens.access !== null && tokens.access !== res.sentWith;
          if (!rotatedMeanwhile) {
            // Already refreshed once for this claim: the session is over.
            if (refreshed) return signedOut();
            const r = await renew();
            if (r === "stale") return stale;
            if (r === "ended") return ended;
          }
          res = await postIfOurs();
          if (!res) return stale;
          if (res.status === 401) return signedOut();
        }
        return claimResultFromResponse(res.status, res.body);
      };
      try {
        const result = await attempt();
        // `stale` is only for a session that's gone. Never drop a current member's scan: if it
        // somehow comes back for this session, report it as a network error they can retry.
        if (!result.ok && result.reason === "stale" && ours()) {
          return { ok: false, reason: "network" };
        }
        return result;
      } catch (error) {
        if (error instanceof RewardsApiError && error.code === "rewards_closed")
          return { ok: false, reason: "rewards_closed" };
        // A failed fetch or an unreachable refresh: the session may still be good.
        return { ok: false, reason: "network" };
      }
    },
  };
}

/** Production with no API base fails closed: every claim is a network failure. */
function createUnavailableScanClient(): ScanClient {
  return {
    source: "live",
    label: "unavailable-scan-client",
    accepts: acceptsTypedCode,
    claim: async () => ({ ok: false, reason: "network" }),
  };
}

/**
 * Live when the build has an API base. Without one, demo-content builds (dev, e2e) use the
 * fixture; no other build does (and `vite.config.ts` refuses to build production without one).
 */
export function createScanClient(baseUrl: string = getApiBaseUrl()): ScanClient {
  const api = createRewardsApi(baseUrl);
  if (!api.available) {
    return __DEMO_CONTENT__ ? createFixtureScanClient() : createUnavailableScanClient();
  }
  return createLiveScanClient({ baseUrl, tokens: tokenStore, refresh: () => api.refresh() });
}
