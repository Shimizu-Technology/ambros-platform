import { defineConfig } from "@playwright/test";

const externalBaseUrl = process.env.E2E_BASE_URL?.trim();
const localPort = Number(process.env.E2E_PORT || 4173);
const localBaseUrl = `http://127.0.0.1:${localPort}`;

export default defineConfig({
  testDir: "./e2e",
  // Current Guam specs run under playwright.current.config.ts against the apps/current build, and
  // admin specs under playwright.admin.config.ts against the admin harness.
  testIgnore: /(current|admin)-.*\.spec\.ts$/,
  fullyParallel: false,
  // A stray test.only would silently skip the rest of the suite in CI (p3.02).
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: "list",
  use: {
    baseURL: externalBaseUrl || localBaseUrl,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
      },
    },
    // Opt-in WebKit run, as in the admin config: E2E_WEBKIT=1.
    ...(process.env.E2E_WEBKIT
      ? [{ name: "webkit", use: { browserName: "webkit" as const } }]
      : []),
  ],
  ...(externalBaseUrl
    ? {}
    : {
        webServer: {
          command: `pnpm --filter @ambros/web preview --host 127.0.0.1 --port ${localPort} --strictPort`,
          url: localBaseUrl,
          reuseExistingServer: false,
          timeout: 30_000,
        },
      }),
});
