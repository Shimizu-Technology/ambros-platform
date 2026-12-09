// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRewardsApi, tokenStore } from "../lib/rewardsApi";
import {
  claimResultFromResponse,
  createFixtureScanClient,
  createLiveScanClient,
  demoClaimCode,
  isClaimCodeShaped,
  normalizeClaimCode,
  TYPED_CODE_MAX_LENGTH,
} from "./claims";

// A synthetic 28-character Crockford base32 code, typed the way the card prints it.
const PRINTED = "7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A";

describe("claim codes (PR #54 contract)", () => {
  it("accepts the 28-character printed code with hyphens, spaces or line breaks", () => {
    expect(PRINTED.length).toBe(34);
    expect(TYPED_CODE_MAX_LENGTH).toBeGreaterThanOrEqual(34);
    expect(normalizeClaimCode(PRINTED)).toHaveLength(28);
    expect(isClaimCodeShaped(PRINTED)).toBe(true);
    expect(isClaimCodeShaped(PRINTED.toLowerCase().replace(/-/g, " "))).toBe(true);
    expect(isClaimCodeShaped(PRINTED.replace(/-/g, "\n"))).toBe(true);
  });

  it("accepts the 9-character demo code and refuses other lengths", () => {
    expect(isClaimCodeShaped(demoClaimCode())).toBe(true);
    expect(isClaimCodeShaped("ABC-123")).toBe(false);
    expect(isClaimCodeShaped("")).toBe(false);
  });
});

describe("claimResultFromResponse", () => {
  it("maps 200 claimed and 200 replayed", () => {
    expect(
      claimResultFromResponse(200, {
        status: "claimed",
        replayed: false,
        points_earned: 25,
        balance: 125,
      }),
    ).toEqual({ ok: true, points: 25, balance: 125, replayed: false });
    expect(
      claimResultFromResponse(200, { replayed: true, points_earned: 25, balance: 125 }),
    ).toMatchObject({ ok: true, replayed: true });
  });

  it.each([
    [401, "signed_out"],
    [404, "not_found"],
    [409, "claimed_by_other"],
    [410, "expired"],
    [429, "rate_limited"],
    [500, "network"],
    [503, "network"],
  ])("maps %i to %s", (status, reason) => {
    expect(claimResultFromResponse(status, { error: "x" })).toEqual({ ok: false, reason });
  });
});

describe("claimResultFromResponse: strict 200 and 410 void", () => {
  it.each([
    ["no body", null],
    ["an array", [{ points_earned: 10, balance: 10 }]],
    ["no balance", { points_earned: 10 }],
    ["no points_earned", { balance: 10 }],
    ["string numbers", { points_earned: "10", balance: "10" }],
  ])("treats a 200 with %s as a network failure, never +0", (_label, body) => {
    expect(claimResultFromResponse(200, body)).toEqual({ ok: false, reason: "network" });
  });

  it("tells a void batch from an expired code", () => {
    expect(claimResultFromResponse(410, { code: "qr_code_void" })).toEqual({
      ok: false,
      reason: "void",
    });
    expect(claimResultFromResponse(410, { code: "qr_code_expired" })).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("fixture scan client", () => {
  it("earns 10 once per code, replays the same code, and refuses a malformed one", async () => {
    const client = createFixtureScanClient();
    expect(await client.claim(PRINTED)).toEqual({
      ok: true,
      points: 10,
      balance: null,
      replayed: false,
    });
    expect(await client.claim(PRINTED.replace(/-/g, ""))).toMatchObject({
      ok: true,
      replayed: true,
      points: 0,
    });
    expect(await client.claim("nope")).toEqual({ ok: false, reason: "format" });
  });
});

describe("live scan client (POST /api/v1/rewards/claims)", () => {
  const BASE = "https://api.current-test.invalid";
  const CODE = PRINTED.replace(/-/g, "");

  function json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  /** A client whose fetch answers from `replies` in order, with a refresh that rotates tokens. */
  function setup(replies: Array<Response | Error>, refreshResult: boolean | Error = true) {
    const tokens = {
      access: "acc-1" as string | null,
      cleared: 0,
      clear() {
        this.access = null;
        this.cleared += 1;
      },
    };
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
      const next = replies.shift();
      if (!next) throw new Error("no reply queued");
      if (next instanceof Error) throw next;
      return next;
    });
    const refresh = vi.fn(async () => {
      if (refreshResult instanceof Error) throw refreshResult;
      if (refreshResult) tokens.access = "acc-2";
      else tokens.access = null;
      return refreshResult;
    });
    const client = createLiveScanClient({
      baseUrl: BASE,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      tokens,
      refresh,
    });
    return { client, fetchImpl, refresh, tokens };
  }

  const earned = {
    status: "claimed",
    replayed: false,
    points_earned: 25,
    balance: 125,
    claimed_at: "2026-12-09T00:00:00Z",
    brand: { name: "Synthetic", slug: "synthetic" },
  };

  it("sends the normalized code only in the body, with the Bearer token", async () => {
    const { client, fetchImpl } = setup([json(200, earned)]);
    expect(await client.claim(PRINTED.toLowerCase())).toEqual({
      ok: true,
      points: 25,
      balance: 125,
      replayed: false,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`${BASE}/api/v1/rewards/claims`);
    expect(url).not.toContain(CODE);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ code: CODE });
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer acc-1");
    expect(JSON.stringify(headers)).not.toContain(CODE);
    expect(init.credentials).toBe("omit");
  });

  it.each([
    [200, { ...earned, replayed: true }, { ok: true, points: 25, balance: 125, replayed: true }],
    [404, { error: "not_found", code: "qr_code_not_found" }, { ok: false, reason: "not_found" }],
    [
      409,
      { error: "already_claimed", message: "Already claimed" },
      { ok: false, reason: "claimed_by_other" },
    ],
    [410, { error: "gone", code: "qr_code_expired" }, { ok: false, reason: "expired" }],
    [410, { error: "gone", code: "qr_code_void" }, { ok: false, reason: "void" }],
    [
      429,
      { error: "rate_limited", retry_after_seconds: 600 },
      { ok: false, reason: "rate_limited" },
    ],
    [500, { error: "boom" }, { ok: false, reason: "network" }],
  ])("maps a %i response", async (status, body, expected) => {
    const { client, refresh } = setup([json(status, body)]);
    expect(await client.claim(PRINTED)).toEqual(expected);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("maps a failed fetch and an unreadable body to network", async () => {
    expect(await setup([new TypeError("offline")]).client.claim(PRINTED)).toEqual({
      ok: false,
      reason: "network",
    });
    const html = new Response("<html>", { status: 200 });
    expect(await setup([html]).client.claim(PRINTED)).toEqual({ ok: false, reason: "network" });
  });

  it("refreshes once on 401 and retries with the new token", async () => {
    const { client, fetchImpl, refresh } = setup([
      json(401, { error: "unauthorized" }),
      json(200, earned),
    ]);
    expect(await client.claim(PRINTED)).toMatchObject({ ok: true, points: 25, balance: 125 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const retry = fetchImpl.mock.calls[1]![1];
    expect((retry.headers as Record<string, string>).Authorization).toBe("Bearer acc-2");
    expect(JSON.parse(String(retry.body))).toEqual({ code: CODE });
  });

  it("is signed out when the refresh is refused, without retrying", async () => {
    const { client, fetchImpl, refresh, tokens } = setup(
      [json(401, { error: "unauthorized" })],
      false,
    );
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "signed_out" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(tokens.cleared).toBe(1);
  });

  it("refreshes only once: a second 401 is signed out and clears the tokens", async () => {
    const { client, fetchImpl, refresh, tokens } = setup([
      json(401, { error: "unauthorized" }),
      json(401, { error: "unauthorized" }),
    ]);
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "signed_out" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(tokens.cleared).toBe(1);
    expect(tokens.access).toBeNull();
  });

  it("never refreshes twice in one claim (no token in memory, then a 401)", async () => {
    const { client, fetchImpl, refresh, tokens } = setup([json(401, { error: "unauthorized" })]);
    tokens.access = null;
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "signed_out" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports network when the refresh can't reach the API", async () => {
    const { client, tokens } = setup(
      [json(401, { error: "unauthorized" })],
      new TypeError("offline"),
    );
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "network" });
    expect(tokens.cleared).toBe(0);
  });

  it("refreshes first when no access token is in memory", async () => {
    const { client, fetchImpl, refresh, tokens } = setup([json(200, earned)]);
    tokens.access = null;
    expect(await client.claim(PRINTED)).toMatchObject({ ok: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0]![1].headers as Record<string, string>).Authorization).toBe(
      "Bearer acc-2",
    );
  });

  it("refuses a code that isn't 28 characters without sending anything", async () => {
    const { client, fetchImpl } = setup([]);
    expect(await client.claim(demoClaimCode())).toEqual({ ok: false, reason: "format" });
    expect(await client.claim("nope")).toEqual({ ok: false, reason: "format" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("live scan client with the real token store", () => {
  afterEach(() => {
    tokenStore.clear();
    sessionStorage.clear();
  });

  it("clears memory and sessionStorage after a second 401", async () => {
    const BASE = "https://api.current-test.invalid";
    tokenStore.set("acc-old", "cgr_stub_old");
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/token/refresh")) {
        return new Response(
          JSON.stringify({
            session: {
              access_token: "acc-new",
              access_token_expires_at: "",
              refresh_token: "cgr_stub_new",
              refresh_token_expires_at: "",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const client = createLiveScanClient({
      baseUrl: BASE,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      tokens: tokenStore,
      refresh: () => api.refresh(),
    });
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "signed_out" });
    // claim, refresh, retried claim
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
  });
});
