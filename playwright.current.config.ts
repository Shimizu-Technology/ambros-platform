import { defineConfig } from "@playwright/test";

// Current Guam (apps/current) e2e, modeled on playwright.config.ts for Ambros. Hermetic: the
// build points VITE_API_BASE_URL at an `.invalid` host and the specs stub every API call.
const externalBaseUrl = process.env.E2E_BASE_URL?.trim();
const localPort = Number(process.env.E2E_CURRENT_PORT || 4174);
const localBaseUrl = `http://127.0.0.1:${localPort}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /current-.*\.spec\.ts$/,
  fullyParallel: false,
  // A stray test.only would silently skip the rest of the suite in CI (p3.02).
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: "list",
  use: {
    baseURL: externalBaseUrl || localBaseUrl,
    // A stuck action fails with its own name and call log instead of a bare test timeout.
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    trace: "retain-on-failure",
    screenshot: "off",
    video: "off",
  },
  // E2E_WEBKIT=1 also runs Safari's engine (iPhone members), like the admin config.
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    ...(process.env.E2E_WEBKIT
      ? [{ name: "webkit", use: { browserName: "webkit" as const } }]
      : []),
  ],
  ...(externalBaseUrl
    ? {}
    : {
        webServer: {
          command: `pnpm --filter @ambros/current preview --host 127.0.0.1 --port ${localPort} --strictPort`,
          url: localBaseUrl,
          reuseExistingServer: false,
          timeout: 30_000,
        },
      }),
});
