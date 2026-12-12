import { defineConfig } from "@playwright/test";

// Admin UI checks: the real admin shell on a synthetic in-memory API (apps/admin/e2e-harness.html,
// served by the Vite dev server). No Clerk, no API, no database.
const port = Number(process.env.E2E_ADMIN_PORT || 4183);
const baseURL = `http://127.0.0.1:${port}`;

// The CSP check (e2e/admin-csp.spec.ts): the built admin, served under the headers its build wrote
// (Content-Security-Policy, X-Frame-Options), with a synthetic Clerk key and Sentry DSN. The spec
// answers those hosts itself, so nothing leaves the machine.
const cspPort = Number(process.env.E2E_ADMIN_CSP_PORT || 4184);
export const ADMIN_CSP_E2E = {
  url: `http://127.0.0.1:${cspPort}/`,
  clerkOrigin: "https://clerk.admin-e2e.invalid",
  apiOrigin: "https://api.admin-e2e.invalid",
  sentryOrigin: "https://o1.ingest.sentry.admin-e2e.invalid",
};
const cspBuildEnv = {
  SITE_INDEXABLE: "false",
  VITE_API_BASE_URL: ADMIN_CSP_E2E.apiOrigin,
  VITE_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("clerk.admin-e2e.invalid$").toString("base64")}`,
  VITE_SENTRY_DSN: "https://e2ekey@o1.ingest.sentry.admin-e2e.invalid/2",
};
const adminExec = "pnpm --filter @ambros/admin exec vite";

export default defineConfig({
  testDir: "./e2e",
  testMatch: /admin-.*\.spec\.ts$/,
  fullyParallel: false,
  // A stray test.only would silently skip the rest of the suite in CI (p3.02).
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    ...(process.env.E2E_WEBKIT
      ? [{ name: "webkit", use: { browserName: "webkit" as const } }]
      : []),
  ],
  webServer: [
    {
      command: `${adminExec} --host 127.0.0.1 --port ${port} --strictPort`,
      url: `${baseURL}/e2e-harness.html`,
      reuseExistingServer: false,
      // The public site addresses, so the "See it on the website" links show (e2e/admin-site-links.spec.ts).
      env: {
        VITE_AMBROS_SITE_URL: "https://ambros.e2e.invalid",
        VITE_CURRENT_SITE_URL: "https://current.e2e.invalid",
      },
      timeout: 60_000,
    },
    {
      // apps/admin/build/ is git-ignored, and separate from dist/ so check:admin-csp's build stays.
      command: `${adminExec} build --outDir build/csp-e2e --emptyOutDir && ${adminExec} preview --outDir build/csp-e2e --host 127.0.0.1 --port ${cspPort} --strictPort`,
      url: ADMIN_CSP_E2E.url,
      reuseExistingServer: false,
      env: cspBuildEnv,
      timeout: 180_000,
    },
  ],
});
