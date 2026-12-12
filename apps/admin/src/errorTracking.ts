// Error tracking (D-24): off unless the build has VITE_SENTRY_DSN. With no DSN this whole branch,
// and the Sentry SDK chunk behind it, is dropped from the build; with one, the SDK loads after the
// app starts, and every event is scrubbed (packages/error-tracking). The CSP allows the DSN's ingest
// origin only when it's set (scripts/vite-csp-plugin.mjs).
declare const __PLATFORM_MODE__: string;

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (dsn && dsn.trim()) {
  void import("@ambros/error-tracking")
    .then(({ initErrorTracking }) =>
      initErrorTracking({ dsn, app: "admin", environment: __PLATFORM_MODE__ ?? "preview" }),
    )
    .catch(() => {
      // Error tracking must never break the app.
    });
}

export {};
