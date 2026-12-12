import { defineConfig } from "@playwright/test";

// Admin UI checks: the real admin shell on a synthetic in-memory API (apps/admin/e2e-harness.html,
// served by the Vite dev server). No Clerk, no API, no database.
const port = Number(process.env.E2E_ADMIN_PORT || 4183);
const baseURL = `http://127.0.0.1:${port}`;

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
  webServer: {
    command: `pnpm --filter @ambros/admin exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/e2e-harness.html`,
    reuseExistingServer: false,
    // The public site addresses, so the "See it on the website" links show (e2e/admin-site-links.spec.ts).
    env: {
      VITE_AMBROS_SITE_URL: "https://ambros.e2e.invalid",
      VITE_CURRENT_SITE_URL: "https://current.e2e.invalid",
    },
    timeout: 60_000,
  },
});
