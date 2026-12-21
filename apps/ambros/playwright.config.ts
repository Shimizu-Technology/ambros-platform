import { defineConfig } from "@playwright/test";
import shared from "../../playwright.config";

// Playwright loads the workspace config as CommonJS from this ESM app.
const base = (shared as { default?: typeof shared }).default ?? shared;

export default defineConfig({
  ...base,
  testDir: "./e2e",
  // Keep browser cases out of the app's Vitest discovery.
  testMatch: "**/*.pw.ts",
});
