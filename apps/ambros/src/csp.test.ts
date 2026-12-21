import { describe, expect, it } from "vitest";
import { ambrosCspSources, PREVIEW_MEDIA_ORIGIN, PREVIEW_UPLOAD_ORIGIN } from "../csp";

const PRODUCTION_ENV = {
  VITE_API_BASE_URL: "https://api.example.test/",
  VITE_MEDIA_BASE_URL: "https://media.example.test/base",
  MEDIA_CDN_BASE_URL: "https://cdn.example.test/photos",
  AMBROS_UPLOAD_ORIGIN: "https://private.example.test",
};

describe("Ambros CSP sources (csp.ts, run by vite.config.ts; D-29)", () => {
  it("names only the site's own origins, never a wildcard", () => {
    const csp = ambrosCspSources(PRODUCTION_ENV, {
      platformMode: "production",
      sentryOrigin: "https://o1.ingest.sentry.example.test",
    });
    expect(csp.baseSources["img-src"]).toEqual([
      "'self'",
      "data:",
      "https://media.example.test",
      "https://cdn.example.test",
    ]);
    expect(csp.baseSources["connect-src"]).toEqual([
      "'self'",
      "https://api.example.test",
      "https://private.example.test",
      "https://challenges.cloudflare.com",
      "https://o1.ingest.sentry.example.test",
    ]);
    const every = [
      ...Object.values(csp.baseSources).flat(),
      ...Object.values(csp.extraSources).flat(),
    ];
    for (const wildcard of ["*", "https:", "http:"]) expect(every).not.toContain(wildcard);
  });

  it("falls back to the test site's buckets on a preview build", () => {
    const csp = ambrosCspSources({}, { platformMode: "preview", sentryOrigin: null });
    expect(csp.baseSources["img-src"]).toEqual(["'self'", "data:", PREVIEW_MEDIA_ORIGIN]);
    expect(csp.baseSources["connect-src"]).toEqual([
      "'self'",
      PREVIEW_UPLOAD_ORIGIN,
      "https://challenges.cloudflare.com",
    ]);
  });

  it("fails a production build without an https API or production media and upload origins", () => {
    const build = (env: Record<string, string | undefined>) => () =>
      ambrosCspSources(env, { platformMode: "production", sentryOrigin: null });
    expect(build(PRODUCTION_ENV)).not.toThrow();
    expect(build({ ...PRODUCTION_ENV, VITE_API_BASE_URL: undefined })).toThrow(/https API/);
    expect(build({ ...PRODUCTION_ENV, AMBROS_UPLOAD_ORIGIN: undefined })).toThrow(/upload/i);
    expect(build({ ...PRODUCTION_ENV, AMBROS_UPLOAD_ORIGIN: PREVIEW_UPLOAD_ORIGIN })).toThrow(
      /upload/i,
    );
    expect(build({ ...PRODUCTION_ENV, MEDIA_CDN_BASE_URL: "http://cdn.example.test" })).toThrow(
      /MEDIA_CDN_BASE_URL/,
    );
    expect(build({ ...PRODUCTION_ENV, MEDIA_CDN_BASE_URL: undefined })).not.toThrow();
    // No fallback to the preview photo bucket in production.
    expect(build({ ...PRODUCTION_ENV, VITE_MEDIA_BASE_URL: undefined })).toThrow(
      /VITE_MEDIA_BASE_URL/,
    );
    expect(build({ ...PRODUCTION_ENV, VITE_MEDIA_BASE_URL: PREVIEW_MEDIA_ORIGIN })).toThrow(
      /VITE_MEDIA_BASE_URL/,
    );
    expect(
      build({
        ...PRODUCTION_ENV,
        MEDIA_CDN_BASE_URL: "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com",
      }),
    ).toThrow(/MEDIA_CDN_BASE_URL/);
  });
});
