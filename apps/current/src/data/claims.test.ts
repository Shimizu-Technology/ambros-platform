// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRewardsApi, tokenStore, type RefreshOutcome } from "../lib/rewardsApi";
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
      session: 1,
      cleared: 0,
      clear() {
        this.access = null;
        this.session += 1;
        this.cleared += 1;
      },
    };
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
      const next = replies.shift();
      if (!next) throw new Error("no reply queued");
      if (next instanceof Error) throw next;
      return next;
    });
    // Like the real refresh: renewed rotates the session; ended clears it.
    const refresh = vi.fn(async (): Promise<RefreshOutcome> => {
      if (refreshResult instanceof Error) throw refreshResult;
      if (refreshResult) {
        tokens.access = "acc-2";
        return "renewed";
      }
      tokens.clear();
      return "ended";
    });
    const client = createLiveScanClient({
      baseUrl: BASE,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      tokens,
      refresh,
    });
    return { client, fetchImpl, refresh, tokens };
  }

  it("distinguishes a closed Rewards program from an outage", async () => {
    const { client } = setup([json(503, { code: "rewards_closed" }), json(503, {})]);
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "rewards_closed" });
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "network" });
  });

  const earned = {
    status: "claimed",
    replayed: false,
    points_earned: 25,
    balance: 125,
    claimed_at: "2026-12-09T00:00:00Z",
    brand: { name: "Synthetic", slug: "synthetic" },
  };

  it.each(["SYN-aBc123456789", "Test-aBc123"])(
    "preserves typed legacy case for %s",
    async (code) => {
      const { client, fetchImpl } = setup([json(200, earned)]);
      expect(client.accepts(code)).toBe(true);
      expect(await client.claim(code)).toMatchObject({ ok: true });
      expect(JSON.parse(String(fetchImpl.mock.calls[0]![1].body))).toEqual({
        code,
        source: "legacy",
      });
    },
  );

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
    tokenStore.set("acc-old");
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/token/refresh")) {
        return new Response(
          JSON.stringify({
            session: {
              access_token: "acc-new",
              access_token_expires_at: "",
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
    expect(localStorage.getItem("cg_rewards_member_v1")).toBeNull();
  });
});

describe("a live claim belongs to the session it started in", () => {
  const BASE = "https://api.current-test.invalid";
  const unauthorized = () =>
    new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  const rotated = (access: string) =>
    new Response(
      JSON.stringify({
        session: {
          access_token: access,
          access_token_expires_at: "",
          refresh_token_expires_at: "",
        },
      }),
      { status: 200 },
    );

  afterEach(() => {
    tokenStore.clear();
    sessionStorage.clear();
  });

  /**
   * The live client and the real Rewards API (single-flight, session-guarded refresh) over one
   * stubbed fetch. Each reply is a function so a test can hold it until after a session switch.
   */
  function live(
    replies: Array<() => Promise<Response>>,
    /** Runs once a refresh settles, before the claim's own continuation sees the outcome. */
    afterRefresh?: (outcome: RefreshOutcome) => void,
  ) {
    const calls: Array<{ url: string; auth: string | undefined; body: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push({
        url,
        auth: headers.Authorization,
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      const next = replies.shift();
      if (!next) throw new Error("no reply queued");
      return next();
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const client = createLiveScanClient({
      baseUrl: BASE,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      tokens: tokenStore,
      refresh: () =>
        api.refresh().then((outcome) => {
          afterRefresh?.(outcome);
          return outcome;
        }),
    });
    return { client, calls };
  }

  function held() {
    let release: (r: Response) => void = () => {};
    const reply = new Promise<Response>((r) => (release = r));
    return { reply: () => reply, release };
  }

  /** Member A signs out and member B signs in on the same tab. */
  const switchToB = () => {
    tokenStore.clear();
    tokenStore.set("acc-b");
  };

  const expectBUntouched = () => {
    expect(tokenStore.access).toBe("acc-b");
    expect(localStorage.getItem("cg_rewards_member_v1")).toBe("1");
  };

  const earnedReply = (points: number, balance: number) => async () =>
    new Response(
      JSON.stringify({ status: "claimed", replayed: false, points_earned: points, balance }),
      { status: 200 },
    );

  it("same session: a delayed 401 after another claim refreshed retries with the new token", async () => {
    tokenStore.set("acc-a");
    const secondPost = held();
    const { client, calls } = live([
      async () => unauthorized(), // claim 1
      secondPost.reply, // claim 2, answered later
      async () => rotated("acc-a2"), // claim 1's refresh
      earnedReply(10, 110), // claim 1's retry
      earnedReply(10, 120), // claim 2's retry
    ]);
    const sessionBefore = tokenStore.session;
    const one = client.claim(PRINTED);
    const two = client.claim("9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    expect(await one).toMatchObject({ ok: true, balance: 110 });
    // The refresh rotated the tokens but it's still the same session.
    expect(tokenStore.session).toBe(sessionBefore);
    secondPost.release(unauthorized());
    expect(await two).toEqual({ ok: true, points: 10, balance: 120, replayed: false });
    const refreshes = calls.filter((c) => c.url.endsWith("/token/refresh"));
    expect(refreshes).toHaveLength(1);
    expect(calls).toHaveLength(5);
    expect(calls[1]!.auth).toBe("Bearer acc-a");
    expect(calls[4]!.auth).toBe("Bearer acc-a2");
    expect(tokenStore.access).toBe("acc-a2");
  });

  it("same session: a 401 during another claim's refresh shares that refresh", async () => {
    tokenStore.set("acc-a");
    const refreshReply = held();
    const { client, calls } = live([
      async () => unauthorized(), // claim 1
      async () => unauthorized(), // claim 2
      refreshReply.reply, // the one shared refresh
      earnedReply(10, 110),
      earnedReply(10, 120),
    ]);
    const one = client.claim(PRINTED);
    const two = client.claim("9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    refreshReply.release(rotated("acc-a2"));
    expect(await one).toMatchObject({ ok: true });
    expect(await two).toMatchObject({ ok: true });
    expect(calls.filter((c) => c.url.endsWith("/token/refresh"))).toHaveLength(1);
    expect(calls.slice(3).map((c) => c.auth)).toEqual(["Bearer acc-a2", "Bearer acc-a2"]);
  });

  it("a 401 that answers after the switch: no refresh, no retry under B", async () => {
    tokenStore.set("acc-a");
    const first = held();
    const { client, calls } = live([first.reply]);
    const pending = client.claim(PRINTED);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    switchToB();
    first.release(unauthorized());
    expect(await pending).toEqual({ ok: false, reason: "stale" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.auth).toBe("Bearer acc-a");
    expectBUntouched();
  });

  it("a second 401 that answers after the switch doesn't clear B's tokens", async () => {
    tokenStore.set("acc-a");
    const retry = held();
    const { client, calls } = live([
      async () => unauthorized(),
      async () => rotated("acc-a2"),
      retry.reply,
    ]);
    const pending = client.claim(PRINTED);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]!.body).toBeNull(); // the refresh token is the cookie, never the body
    expect(calls[2]!.auth).toBe("Bearer acc-a2");
    switchToB();
    retry.release(unauthorized());
    expect(await pending).toEqual({ ok: false, reason: "stale" });
    expect(calls).toHaveLength(3);
    expectBUntouched();
  });

  it("a refresh that answers after the switch: no retry with B's token", async () => {
    tokenStore.set("acc-a");
    const refreshReply = held();
    const { client, calls } = live([async () => unauthorized(), refreshReply.reply]);
    const pending = client.claim(PRINTED);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    switchToB();
    refreshReply.release(rotated("acc-a2"));
    expect(await pending).toEqual({ ok: false, reason: "stale" });
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.auth === "Bearer acc-b")).toBe(false);
    expectBUntouched();
  });

  it("a switch right after a renewed refresh: the retry isn't posted under B", async () => {
    tokenStore.set("acc-a");
    const outcomes: RefreshOutcome[] = [];
    const { client, calls } = live(
      [async () => unauthorized(), async () => rotated("acc-a2")],
      (outcome) => {
        outcomes.push(outcome);
        switchToB(); // after the refresh stored A's new tokens, before the retry posts
      },
    );
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "stale" });
    expect(outcomes).toEqual(["renewed"]);
    // The first post (A's token) and the refresh; no retry.
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.auth === "Bearer acc-b")).toBe(false);
    expectBUntouched();
  });

  it("a switch right after the first refresh (no token in memory): nothing posted under B", async () => {
    localStorage.setItem("cg_rewards_member_v1", "1");
    tokenStore.access = null;
    const { client, calls } = live([async () => rotated("acc-a2")], () => switchToB());
    expect(await client.claim(PRINTED)).toEqual({ ok: false, reason: "stale" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toMatch(/\/token\/refresh$/);
    expectBUntouched();
  });

  it("a refused refresh that answers after the switch doesn't clear B's tokens", async () => {
    tokenStore.set("acc-a");
    const refreshReply = held();
    const { client, calls } = live([async () => unauthorized(), refreshReply.reply]);
    const pending = client.claim(PRINTED);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    switchToB();
    refreshReply.release(unauthorized());
    expect(await pending).toEqual({ ok: false, reason: "stale" });
    expectBUntouched();
  });
});
