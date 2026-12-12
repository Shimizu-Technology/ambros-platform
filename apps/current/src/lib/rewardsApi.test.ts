// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRewardsApi,
  ERROR_COPY,
  errorCodeFor,
  parseNotifyKey,
  RewardsApiError,
  tokenStore,
} from "./rewardsApi";

const BASE = "https://api.current-test.invalid";

function reply(status: number, body?: unknown) {
  return vi.fn(async () =>
    body === undefined
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
  );
}

afterEach(() => {
  tokenStore.clear();
  sessionStorage.clear();
});

const signup = {
  birthDate: "1990-01-15",
  contact: { phone: "+16710000000" },
  attested: true,
  smsOptIn: false,
};

describe("Rewards API client", () => {
  it("joins and signs in by email: the address in place of the phone, and no optional email", async () => {
    const fetchImpl = reply(202, {
      status: "otp_sent",
      message: "",
      preview_mode: true,
      expires_in_seconds: 600,
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await api.signup({
      ...signup,
      contact: { email: "member@example.test" },
      email: "ignored@example.test",
      emailOptIn: true,
      emailConsentVersion: "v1",
    });
    await api.requestCode({ email: "member@example.test" }, "tok");
    const bodies = fetchImpl.mock.calls.map((c) =>
      JSON.parse(String((c as unknown as [string, RequestInit])[1].body)),
    );
    expect(bodies[0]).toMatchObject({ email: "member@example.test", email_marketing_opt_in: true });
    expect(bodies[0]).not.toHaveProperty("phone");
    expect(bodies[1]).toEqual({ email: "member@example.test", turnstile_token: "tok" });
  });

  it("posts the signup shape the API permits", async () => {
    const fetchImpl = reply(202, {
      status: "otp_sent",
      message: "",
      preview_mode: true,
      expires_in_seconds: 600,
      sandbox_otp: "123456",
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const res = await api.signup(signup);
    expect(res.sandbox_otp).toBe("123456");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/rewards/signup`);
    expect(JSON.parse(String(init.body))).toEqual({
      birth_date: "1990-01-15",
      phone: "+16710000000",
      exclusion_attested: true,
      guam_residency_attested: true,
      sms_marketing_opt_in: false,
    });
  });

  it.each([
    [422, "under_21"],
    [422, "invalid_birth_date"],
    [422, "sandbox_number_not_allowed"],
    [422, "attestation_required"],
    [422, "turnstile_failed"],
    [429, "otp_rate_limited"],
    [409, "signup_conflict"],
    [503, "otp_delivery_unavailable"],
  ])("maps a %i %s refusal to its code and calm copy", async (status, code) => {
    const api = createRewardsApi(
      BASE,
      reply(status, { error: "x", code, message: "server text" }) as unknown as typeof fetch,
    );
    const error = await api.signup(signup).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RewardsApiError);
    expect((error as RewardsApiError).code).toBe(code);
    expect((error as RewardsApiError).message).toBe(ERROR_COPY[code as keyof typeof ERROR_COPY]);
  });

  it("maps unknown refusals, network failures and a missing API base", async () => {
    const unknown = createRewardsApi(
      BASE,
      reply(500, { error: "boom" }) as unknown as typeof fetch,
    );
    await expect(unknown.signup(signup)).rejects.toMatchObject({ code: "unknown" });
    const offline = createRewardsApi(
      BASE,
      vi.fn(async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch,
    );
    await expect(offline.signup(signup)).rejects.toMatchObject({ code: "network" });
    const none = createRewardsApi("", reply(200, {}) as unknown as typeof fetch);
    expect(none.available).toBe(false);
    await expect(none.signup(signup)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("keeps the access token in memory and the refresh token in sessionStorage", async () => {
    const session = {
      access_token: "acc-1",
      access_token_expires_at: "2099-01-01T00:00:00Z",
      refresh_token: "cgr_1",
      refresh_token_expires_at: "2099-01-01T00:00:00Z",
    };
    const consumer = {
      public_reference: "cg_1",
      status: "active",
      phone_masked: "•••-•••-0000",
      age_verified: true,
      sms_marketing_opt_in: false,
    };
    const api = createRewardsApi(
      BASE,
      reply(200, { session, consumer, age_verified: true }) as unknown as typeof fetch,
    );
    const account = await api.verify({ phone: "+16710000000" }, "123456");
    expect(account.public_reference).toBe("cg_1");
    expect(tokenStore.access).toBe("acc-1");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_1");
    expect(JSON.stringify({ ...localStorage })).not.toContain("acc-1");
  });

  it("restores a session with the stored refresh token, and clears it on 401", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_old");
    const session = {
      access_token: "acc-2",
      access_token_expires_at: "",
      refresh_token: "cgr_new",
      refresh_token_expires_at: "",
    };
    const consumer = {
      public_reference: "cg_2",
      status: "active",
      phone_masked: null,
      age_verified: true,
      sms_marketing_opt_in: false,
    };
    const fetchImpl = vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/token/refresh") ? { session } : { consumer, age_verified: true },
          ),
          { status: 200 },
        ),
    );
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    expect((await api.restore())?.public_reference).toBe("cg_2");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_new");
    const meCall = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect((meCall[1].headers as Record<string, string>).Authorization).toBe("Bearer acc-2");

    const expired = createRewardsApi(
      BASE,
      reply(401, {
        error: "unauthorized",
        code: "invalid_refresh_token",
      }) as unknown as typeof fetch,
    );
    expect(await expired.restore()).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
  });

  it("gives up a stalled restore at its deadline, aborting the request and keeping the token", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_slow");
    let signal: AbortSignal | undefined;
    // Honours the abort, like a real fetch.
    const stalls = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init.signal ?? undefined;
          init.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
    );
    const api = createRewardsApi(BASE, stalls as unknown as typeof fetch, 30);
    expect(await api.restore()).toBeNull();
    expect(signal?.aborted).toBe(true);
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_slow");

    // Ignores the abort entirely: the deadline still settles the restore.
    tokenStore.clear();
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_slow");
    const deaf = vi.fn(() => new Promise<Response>(() => {}));
    const deafApi = createRewardsApi(BASE, deaf as unknown as typeof fetch, 30);
    expect(await deafApi.restore()).toBeNull();
  });

  it("signs out with the refresh token and clears both tokens", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_x");
    tokenStore.access = "acc-x";
    const fetchImpl = reply(204);
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await api.signOut();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/rewards/session`);
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({ refresh_token: "cgr_x" });
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
  });
});

describe("token refresh and the balance", () => {
  const session = {
    access_token: "acc-r",
    access_token_expires_at: "",
    refresh_token: "cgr_rotated",
    refresh_token_expires_at: "",
  };

  it("shares one refresh between overlapping callers (the token rotates on use)", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_once");
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchImpl = vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify({ session }), { status: 200 });
    });
    const a = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const b = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const both = Promise.all([a.refresh(), b.refresh(), a.refresh()]);
    release();
    expect(await both).toEqual(["renewed", "renewed", "renewed"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(tokenStore.access).toBe("acc-r");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_rotated");
  });

  it("clears both tokens when the refresh is refused, and rejects on a network failure", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_dead");
    tokenStore.access = "acc-dead";
    const refused = createRewardsApi(
      BASE,
      reply(401, {
        error: "unauthorized",
        code: "invalid_refresh_token",
      }) as unknown as typeof fetch,
    );
    expect(await refused.refresh()).toBe("ended");
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();

    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_kept");
    const offline = createRewardsApi(
      BASE,
      vi.fn(async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch,
    );
    await expect(offline.refresh()).rejects.toMatchObject({ code: "network" });
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_kept");
  });

  it("with no refresh token, drops a stale access token too", async () => {
    tokenStore.access = "acc-stale";
    const fetchImpl = reply(200, {});
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    expect(await api.refresh()).toBe("ended");
    expect(tokenStore.access).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  /** A refresh whose response waits until `release` is called. */
  function heldRefresh(status: number, body: unknown) {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchImpl = vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify(body), { status });
    });
    return { api: createRewardsApi(BASE, fetchImpl as unknown as typeof fetch), release };
  }

  it("a sign-out during a refresh wins: the late session isn't kept", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_before");
    const { api, release } = heldRefresh(200, { session });
    const pending = api.refresh();
    tokenStore.clear(); // signOut()
    release();
    expect(await pending).toBe("superseded");
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
  });

  it("a sign-in during a refresh wins: a late 401 doesn't clear the new session", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_before");
    const { api, release } = heldRefresh(401, { error: "unauthorized" });
    const pending = api.refresh();
    tokenStore.set("acc-verified", "cgr_verified"); // verify()
    release();
    expect(await pending).toBe("superseded");
    expect(tokenStore.access).toBe("acc-verified");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_verified");
  });

  it("a sign-in during a refresh wins: a late success doesn't overwrite it", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_before");
    const { api, release } = heldRefresh(200, { session });
    const pending = api.refresh();
    tokenStore.set("acc-verified", "cgr_verified");
    release();
    expect(await pending).toBe("superseded");
    expect(tokenStore.access).toBe("acc-verified");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_verified");
  });

  it("doesn't share a refresh started before a sign-in with a caller after it", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_before");
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const sent: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const token = JSON.parse(String(init.body)).refresh_token as string;
      sent.push(token);
      if (token === "cgr_before") {
        await gate;
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          session: { ...session, access_token: "acc-new", refresh_token: "cgr_new" },
        }),
        { status: 200 },
      );
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const old = api.refresh();
    tokenStore.set("acc-verified", "cgr_verified"); // sign-out, then a new sign-in
    const fresh = api.refresh();
    expect(await fresh).toBe("renewed");
    release();
    expect(await old).toBe("superseded");
    expect(sent).toEqual(["cgr_before", "cgr_verified"]);
    expect(tokenStore.access).toBe("acc-new");
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBe("cgr_new");
  });

  it("a refresh rotates the tokens within the same session; sign-in and clear start new ones", async () => {
    sessionStorage.setItem("cg_rewards_refresh_v1", "cgr_before");
    const before = tokenStore.session;
    const api = createRewardsApi(BASE, reply(200, { session }) as unknown as typeof fetch);
    expect(await api.refresh()).toBe("renewed");
    expect(tokenStore.session).toBe(before);
    expect(tokenStore.access).toBe("acc-r");
    tokenStore.set("acc-new", "cgr_new");
    expect(tokenStore.session).toBe(before + 1);
    tokenStore.clear();
    expect(tokenStore.session).toBe(before + 2);
  });

  it("reads points_balance from /me", async () => {
    tokenStore.access = "acc-me";
    const consumer = {
      public_reference: "cg_3",
      status: "active",
      phone_masked: null,
      age_verified: true,
      sms_marketing_opt_in: false,
    };
    const api = createRewardsApi(
      BASE,
      reply(200, { consumer, age_verified: true, points_balance: 135 }) as unknown as typeof fetch,
    );
    expect((await api.me()).points_balance).toBe(135);
    const old = createRewardsApi(
      BASE,
      reply(200, { consumer, age_verified: true }) as unknown as typeof fetch,
    );
    expect((await old.me()).points_balance).toBeNull();
  });
});

describe("preferences and closure (slice N2)", () => {
  const consumer = {
    public_reference: "cg_4",
    status: "active",
    phone_masked: "•••-•••-0142",
    age_verified: true,
    sms_marketing_opt_in: true,
    email: "member@example.test",
    email_verified: false,
    email_marketing_opt_in: false,
  };

  it("PATCHes only the fields given, with the wording version, and reads the saved member", async () => {
    tokenStore.access = "acc-p";
    const fetchImpl = reply(200, { consumer, age_verified: true, points_balance: 12 });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const saved = await api.updatePreferences({ smsOptIn: true, smsConsentVersion: "sms-app-v" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/rewards/me`);
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer acc-p");
    expect(JSON.parse(String(init.body))).toEqual({
      sms_marketing_opt_in: true,
      sms_consent_text_version: "sms-app-v",
    });
    expect(saved).toMatchObject({
      email: "member@example.test",
      email_verified: false,
      sms_marketing_opt_in: true,
    });

    await api.updatePreferences({ email: null });
    const [, removal] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(removal.body))).toEqual({ email: "" });
  });

  it("closes the account with DELETE /me and drops the tokens", async () => {
    tokenStore.set("acc-c", "cgr_c");
    const fetchImpl = reply(200, { status: "closed", public_reference: "cg_4" });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await api.closeAccount();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/rewards/me`);
    expect(init.method).toBe("DELETE");
    expect(tokenStore.access).toBeNull();
    expect(tokenStore.readRefresh()).toBeNull();
  });
});

describe("Notify me and email confirmation (slice N3)", () => {
  it("lists, saves and takes back Notify me, and reads the notice on /me", async () => {
    tokenStore.access = "acc-n";
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/notify_interests") && init?.method === "GET") {
        return new Response(
          JSON.stringify({
            interests: [
              { target_type: "promotion", target_id: 12, created_at: "2026-12-11T00:00:00Z" },
              { target_type: "event", target_id: 3 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ status: "recorded" }), { status: 201 });
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    expect(await api.notifyInterests()).toEqual([{ type: "promotion", id: 12 }]);

    await api.setNotifyInterest({ type: "reward_item", id: 34 }, true);
    const [postUrl, post] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(postUrl).toBe(`${BASE}/api/v1/rewards/notify_interests`);
    expect(post.method).toBe("POST");
    expect(JSON.parse(String(post.body))).toEqual({ target_type: "reward_item", target_id: 34 });

    await api.setNotifyInterest({ type: "reward_item", id: 34 }, false);
    const [deleteUrl, del] = fetchImpl.mock.calls[2] as unknown as [string, RequestInit];
    expect(deleteUrl).toBe(`${BASE}/api/v1/rewards/notify_interests/reward_item/34`);
    expect(del.method).toBe("DELETE");
  });

  it("keeps the Notify me notice from /me, and drops a malformed one", async () => {
    tokenStore.access = "acc-m";
    const consumer = {
      public_reference: "cg_n",
      status: "active",
      phone_masked: "•••-•••-0142",
      age_verified: true,
      sms_marketing_opt_in: false,
      notify_notice: { at: "2026-12-11T00:00:00.123456Z", text: "“Spec Hat” is back in stock." },
    };
    const api = createRewardsApi(
      BASE,
      reply(200, { consumer, points_balance: 5 }) as unknown as typeof fetch,
    );
    expect((await api.me()).notify_notice).toEqual({
      at: "2026-12-11T00:00:00.123456Z",
      text: "“Spec Hat” is back in stock.",
    });
    const broken = createRewardsApi(
      BASE,
      reply(200, {
        consumer: { ...consumer, notify_notice: { at: 5 } },
      }) as unknown as typeof fetch,
    );
    expect((await broken.me()).notify_notice).toBeNull();
  });

  it("reads only well-formed keys", () => {
    expect(parseNotifyKey("promotion:12")).toEqual({ type: "promotion", id: 12 });
    expect(parseNotifyKey("reward_item:34")).toEqual({ type: "reward_item", id: 34 });
    for (const key of ["drop-07", "promotion:0", "promotion:1x", "event:3", "promotion:-2"]) {
      expect(parseNotifyKey(key)).toBeNull();
    }
  });

  it("asks for a new confirm link, and names the limit when it's too soon", async () => {
    tokenStore.access = "acc-e";
    const sent = reply(202, { status: "sent" });
    expect(
      await createRewardsApi(BASE, sent as unknown as typeof fetch).resendEmailConfirmation(),
    ).toBe("sent");
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/v1/rewards/me/email_confirmation`);
    expect(init.method).toBe("POST");

    const limited = reply(429, { code: "confirmation_rate_limited", retry_after_seconds: 40 });
    await expect(
      createRewardsApi(BASE, limited as unknown as typeof fetch).resendEmailConfirmation(),
    ).rejects.toMatchObject({ code: "confirmation_rate_limited" });
  });
});

describe("errorCodeFor", () => {
  it("keeps a known API code, including the throttle's rate_limited", () => {
    expect(errorCodeFor(422, "under_21")).toBe("under_21");
    expect(errorCodeFor(429, "rate_limited")).toBe("rate_limited");
  });

  it("falls back on the status for unknown or missing codes", () => {
    expect(errorCodeFor(429, undefined)).toBe("rate_limited");
    expect(errorCodeFor(429, "something_new")).toBe("rate_limited");
    for (const status of [502, 503, 504]) {
      expect(errorCodeFor(status, null)).toBe("service_unavailable");
    }
    expect(errorCodeFor(500, null)).toBe("unknown");
  });

  it("surfaces a bare 503 from a proxy as the calm busy message", async () => {
    const api = createRewardsApi(BASE, reply(503) as unknown as typeof fetch);
    await expect(api.signup(signup)).rejects.toMatchObject({
      code: "service_unavailable",
      message: ERROR_COPY.service_unavailable,
    });
  });
});

describe("member calls are bound to their session (p2.06)", () => {
  it("refreshes once on a 401 and retries within the same session", async () => {
    tokenStore.set("access-a", "refresh-a");
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(
        `${url.replace(BASE, "")} ${(init.headers as Record<string, string>).Authorization ?? ""}`,
      );
      if (url.endsWith("/token/refresh")) {
        return new Response(
          JSON.stringify({ session: { access_token: "access-a2", refresh_token: "refresh-a2" } }),
          { status: 200 },
        );
      }
      if (calls.filter((c) => c.startsWith("/api/v1/rewards/redemptions")).length === 1) {
        return new Response(JSON.stringify({ code: "invalid_consumer_token" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({ redemption: { confirmation_code: "CG-AAA234" }, points_balance: 5 }),
        { status: 201 },
      );
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    const res = await api.redeem({ itemId: "hat", entries: 1 });
    expect(res.points_balance).toBe(5);
    expect(calls).toEqual([
      "/api/v1/rewards/redemptions Bearer access-a",
      "/api/v1/rewards/token/refresh ",
      "/api/v1/rewards/redemptions Bearer access-a2",
    ]);
  });

  it("never retries one member's redemption with the next member's token", async () => {
    tokenStore.set("access-a", "refresh-a");
    const sent: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      sent.push(
        `${url.replace(BASE, "")} ${(init.headers as Record<string, string>).Authorization ?? ""}`,
      );
      if (url.endsWith("/redemptions")) {
        // Member B signs in while A's request is out; A's answer is a late 401.
        tokenStore.set("access-b", "refresh-b");
        return new Response(JSON.stringify({ code: "invalid_consumer_token" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({ session: { access_token: "access-b2", refresh_token: "refresh-b2" } }),
        { status: 200 },
      );
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await expect(api.redeem({ itemId: "hat", entries: 1 })).rejects.toMatchObject({
      code: "session_changed",
      status: 0,
    });
    expect(sent).toEqual(["/api/v1/rewards/redemptions Bearer access-a"]);
    expect(tokenStore.access).toBe("access-b");
  });
});

describe("member calls when a session ends or changes (p2.06 round 2)", () => {
  it("reports an expired session (401) when the refresh is refused, not a session change", async () => {
    tokenStore.set("access-a", "refresh-a");
    const fetchImpl = vi.fn(async (url: string) =>
      url.endsWith("/token/refresh")
        ? new Response(JSON.stringify({ code: "invalid_refresh_token" }), { status: 401 })
        : new Response(JSON.stringify({ code: "invalid_consumer_token" }), { status: 401 }),
    );
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await expect(api.redeem({ itemId: "hat", entries: 1 })).rejects.toMatchObject({
      code: "invalid_consumer_token",
      status: 401,
    });
    expect(tokenStore.access).toBeNull();
  });

  it("turns a late 401 on the retry into session_changed once another member signed in", async () => {
    tokenStore.set("access-a", "refresh-a");
    let posts = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/token/refresh")) {
        return new Response(
          JSON.stringify({ session: { access_token: "access-a2", refresh_token: "refresh-a2" } }),
          { status: 200 },
        );
      }
      posts += 1;
      // The retry is in flight when member B signs in; its answer is a 401 for A's revoked session.
      if (posts === 2) tokenStore.set("access-b", "refresh-b");
      return new Response(JSON.stringify({ code: "invalid_consumer_token" }), { status: 401 });
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await expect(api.cancelRedemption("CG-AAA234")).rejects.toMatchObject({
      code: "session_changed",
      status: 0,
    });
    expect(tokenStore.access).toBe("access-b");
  });

  it("sends the confirmed kind, total and intent key", async () => {
    tokenStore.set("access-a", "refresh-a");
    const fetchImpl = reply(201, {
      redemption: { confirmation_code: "CG-AAA234" },
      points_balance: 5,
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    await api.redeem({
      itemId: "hat",
      kind: "pickup",
      expectedPoints: 80,
      requestKey: "test-request-key",
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      reward_item_id: "hat",
      kind: "pickup",
      expected_points: 80,
      request_key: "test-request-key",
    });
  });
});

describe("the balance read renews an expired token (p2.06 round 3)", () => {
  it("refreshes once on a 401 from /me and returns the balance", async () => {
    tokenStore.set("access-old", "refresh-a");
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/token/refresh")) {
        return new Response(
          JSON.stringify({ session: { access_token: "access-new", refresh_token: "refresh-b" } }),
          { status: 200 },
        );
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === "Bearer access-new"
        ? new Response(
            JSON.stringify({ consumer: { public_reference: "CGR-X" }, points_balance: 120 }),
            { status: 200 },
          )
        : new Response(JSON.stringify({ code: "invalid_consumer_token" }), { status: 401 });
    });
    const api = createRewardsApi(BASE, fetchImpl as unknown as typeof fetch);
    expect((await api.me()).points_balance).toBe(120);
  });
});
