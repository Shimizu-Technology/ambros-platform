// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRewardsApi,
  ERROR_COPY,
  errorCodeFor,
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

const signup = { birthDate: "1990-01-15", phone: "+16710000000", attested: true, smsOptIn: false };

describe("Rewards API client", () => {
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
    const account = await api.verify("+16710000000", "123456");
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
