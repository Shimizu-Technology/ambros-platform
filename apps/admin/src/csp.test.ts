import { describe, expect, it } from "vitest";
import { adminCspSources, clerkFrontendApiOrigin } from "../csp";

const key = (host: string, kind = "live") =>
  `pk_${kind}_${Buffer.from(`${host}$`).toString("base64")}`;

describe("admin CSP sources (csp.ts, run by vite.config.ts; D-28)", () => {
  it("finds Clerk's Frontend API origin in the publishable key", () => {
    expect(clerkFrontendApiOrigin(key("clerk.admin.example.test"))).toBe(
      "https://clerk.admin.example.test",
    );
    expect(clerkFrontendApiOrigin(key("intent-sparrow-306.clerk.accounts.dev", "test"))).toBe(
      "https://intent-sparrow-306.clerk.accounts.dev",
    );
    expect(clerkFrontendApiOrigin(undefined)).toBeNull();
    expect(clerkFrontendApiOrigin("  ")).toBeNull();
    expect(() => clerkFrontendApiOrigin("sk_live_abc")).toThrow(/publishable key/);
    expect(() => clerkFrontendApiOrigin("pk_liv_abc")).toThrow(/publishable key/);
    expect(() =>
      clerkFrontendApiOrigin(`pk_live_${Buffer.from("not a host").toString("base64")}`),
    ).toThrow(/Frontend API host/);
  });

  it("names only the admin's own origins: API, Clerk, uploads, media, Turnstile and Sentry", () => {
    const csp = adminCspSources(
      {
        VITE_API_BASE_URL: "https://api.example.test/",
        VITE_CLERK_PUBLISHABLE_KEY: key("clerk.admin.example.test"),
        VITE_CURRENT_MEDIA_BASE_URL: "https://media.example.test/base",
        MEDIA_CDN_BASE_URL: "https://cdn.example.test/photos",
        ADMIN_UPLOAD_ORIGIN: "https://private.example.test",
      },
      { platformMode: "production", sentryOrigin: "https://o1.ingest.sentry.example.test" },
    );
    expect(csp.baseSources["connect-src"]).toEqual([
      "'self'",
      "https://api.example.test",
      "https://clerk.admin.example.test",
      "https://cdn.protect.clerk.com",
      "https://*.client.protect.clerk.com:*",
      "https://private.example.test",
      "https://challenges.cloudflare.com",
      "https://o1.ingest.sentry.example.test",
    ]);
    expect(csp.baseSources["img-src"]).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://img.clerk.com",
      "https://media.example.test",
      "https://cdn.example.test",
    ]);
    expect(csp.extraSources["script-src"]).toEqual([
      "https://clerk.admin.example.test",
      "https://cdn.protect.clerk.com",
      "https://challenges.cloudflare.com",
    ]);
    expect(csp.extraHeaders).toEqual({ "X-Frame-Options": "DENY" });
    expect(csp.baseSources["form-action"]).toEqual(["'self'"]);
  });

  it("uses the test site's buckets by default, and refuses a production build without the upload origin", () => {
    const preview = adminCspSources({}, { platformMode: "preview", sentryOrigin: null });
    expect(preview.baseSources["connect-src"]).toEqual([
      "'self'",
      "http://localhost:3000",
      "https://ambros-private-preview.s3.ap-southeast-1.amazonaws.com",
      "https://challenges.cloudflare.com",
    ]);
    const production = {
      VITE_API_BASE_URL: "https://api.example.test",
      VITE_CLERK_PUBLISHABLE_KEY: key("clerk.admin.example.test"),
      VITE_CURRENT_MEDIA_BASE_URL: "https://media.example.test",
      ADMIN_UPLOAD_ORIGIN: "https://private.example.test",
    };
    const build = (env: Record<string, string | undefined>) => () =>
      adminCspSources(env, { platformMode: "production", sentryOrigin: null });
    expect(build(production)).not.toThrow();
    for (const api of [undefined, "http://localhost:3000"]) {
      expect(build({ ...production, VITE_API_BASE_URL: api })).toThrow(/VITE_API_BASE_URL/);
    }
    for (const clerkKey of [undefined, key("clerk.admin.example.test", "test")]) {
      expect(build({ ...production, VITE_CLERK_PUBLISHABLE_KEY: clerkKey })).toThrow(/pk_live_/);
    }
    expect(build({ ...production, MEDIA_CDN_BASE_URL: "http://cdn.example.test" })).toThrow(
      /https media/,
    );
    for (const upload of [
      undefined,
      "https://ambros-private-preview.s3.ap-southeast-1.amazonaws.com",
    ]) {
      expect(build({ ...production, ADMIN_UPLOAD_ORIGIN: upload })).toThrow(/ADMIN_UPLOAD_ORIGIN/);
    }
  });
});
