import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import {
  buildAgeGateCookieHeader,
  buildClearAgeGateCookieHeader,
  parseAgeGateCookie,
  refreshFromServerVerified,
} from "./cookies.js";
import { REMEMBER_ME_MAX_AGE_SECONDS } from "./types.js";

describe("Host-only per-origin cookies & copy-version invalidation (Test #12)", () => {
  it("never sets Domain= attribute and defaults to session-only", () => {
    const header = buildAgeGateCookieHeader({
      cookieName: "ambros_age",
      copyVersion: 1,
      state: "ok",
      rememberMe: false,
      isSecure: true,
    });

    expect(header).toBe("ambros_age=v1.ok; Path=/; SameSite=Lax; Secure");
    expect(header).not.toMatch(/Domain=/i);
    expect(header).not.toMatch(/Max-Age=/i);
    expect(header).not.toMatch(/Expires=/i);
  });

  it("adds Max-Age=2592000 only when rememberMe is explicitly checked on ok state", () => {
    const header = buildAgeGateCookieHeader({
      cookieName: "cg_age",
      copyVersion: 1,
      state: "ok",
      rememberMe: true,
      isSecure: true,
    });

    expect(header).toBe(
      `cg_age=v1.ok; Path=/; SameSite=Lax; Max-Age=${REMEMBER_ME_MAX_AGE_SECONDS}; Secure`,
    );
    expect(header).not.toMatch(/Domain=/i);
  });

  it("keeps restricted lockout cookie strictly session-only with zero DOB digits", () => {
    const header = buildAgeGateCookieHeader({
      cookieName: "cg_age",
      copyVersion: 1,
      state: "restricted",
      rememberMe: true,
      isSecure: true,
    });

    expect(header).toBe("cg_age=v1.restricted; Path=/; SameSite=Lax; Secure");
    expect(header).not.toMatch(/Max-Age=/i);
    expect(header).not.toMatch(/Domain=/i);
  });

  it("invalidates prior passes when copyVersion bumps and isolates ambros_age vs cg_age", () => {
    expect(parseAgeGateCookie("ambros_age=v1.ok", "ambros_age", 1)).toBe("ok");
    expect(parseAgeGateCookie("ambros_age=v1.ok", "ambros_age", 2)).toBe("pending");
    expect(parseAgeGateCookie("ambros_age=v1.ok", "cg_age", 1)).toBe("pending");
    expect(parseAgeGateCookie("cg_age=v1.restricted", "cg_age", 1)).toBe("restricted");
  });

  it("fails safe without throwing on malformed percent-encoded cookie values", () => {
    expect(() => parseAgeGateCookie("cg_age=%E0%A4%A", "cg_age", 1)).not.toThrow();
    expect(parseAgeGateCookie("cg_age=%E0%A4%A", "cg_age", 1)).toBe("pending");
    expect(parseAgeGateCookie("other=%E0%A4%A; cg_age=v1.ok", "cg_age", 1)).toBe("ok");
  });

  it("clears cookie without Domain= attribute", () => {
    const clear = buildClearAgeGateCookieHeader({ cookieName: "ambros_age", isSecure: true });
    expect(clear).toBe("ambros_age=; Path=/; Max-Age=0; SameSite=Lax; Secure");
    expect(clear).not.toMatch(/Domain=/i);
  });

  it("refreshes client PWA state ONLY when /api/v1/rewards/me returns explicit age_verified: true", () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app" inert></div></body></html>', {
      url: "https://current.shimizu-technology.com/",
    });

    expect(
      refreshFromServerVerified({
        cookieName: "cg_age",
        copyVersion: 1,
        payload: { age_verified: false },
        doc: dom.window.document,
      }),
    ).toBe(false);
    expect(dom.window.document.documentElement.dataset.age).toBeUndefined();

    expect(
      refreshFromServerVerified({
        cookieName: "cg_age",
        copyVersion: 1,
        payload: { age_verified: "true" },
        doc: dom.window.document,
      }),
    ).toBe(false);

    expect(
      refreshFromServerVerified({
        cookieName: "cg_age",
        copyVersion: 1,
        payload: { age_verified: true },
        doc: dom.window.document,
      }),
    ).toBe(true);
    expect(dom.window.document.documentElement.dataset.age).toBe("ok");
    expect(dom.window.document.getElementById("app")?.hasAttribute("inert")).toBe(false);
    expect(parseAgeGateCookie(dom.window.document.cookie, "cg_age", 1)).toBe("ok");
  });
});
