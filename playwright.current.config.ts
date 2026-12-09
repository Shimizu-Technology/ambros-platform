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
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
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
