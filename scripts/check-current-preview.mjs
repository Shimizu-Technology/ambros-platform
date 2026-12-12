import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCurrentCspBuild } from "./check-current-csp.mjs";
import {
  builds,
  buildCurrent,
  bundleText,
  DEMO_CONTROL_MARKERS,
  demoWordCopy,
  demoWordSelfTest,
  FIXTURE_MARKERS,
  markersIn,
  repoRoot,
  SANDBOX_MARKERS,
} from "./current-build-markers.mjs";

/**
 * Builds apps/current exactly as Netlify builds the preview site (apps/current/netlify.toml
 * [build.environment]) into a temp folder and checks that it has production content on preview
 * infrastructure:
 *  - no fixture content (src/data/fixtures.ts: the demo drop, past drops, events, catalog, pickup
 *    windows) and no demo control (drop-state strip, Member view, ?as= / ?drop=, simulated scan,
 *    "scan again", demo raffle and booking notes);
 *  - no user-visible string that says "demo" or "sample" (scripts/current-build-markers.mjs lists
 *    the preview-infrastructure exceptions);
 *  - the preview infrastructure stays: PLATFORM_MODE=preview (preview API and media), noindex
 *    headers, and a CSP naming the preview API and media origins;
 *  - netlify.toml sets VITE_DEMO_CONTENT = "false" explicitly;
 *  - VITE_DEMO_CONTENT=true with PLATFORM_MODE=production, or a value other than true/false,
 *    fails the build.
 * As a guard on the guard, a VITE_DEMO_CONTENT=true build must contain every marker, so a renamed
 * string can't make this check pass by accident.
 */

const netlifyToml = fs.readFileSync(path.join(repoRoot, "apps/current/netlify.toml"), "utf8");

/** The `[build.environment]` table of netlify.toml (flat `KEY = "value"` lines). */
function netlifyBuildEnv(toml) {
  const section = toml.match(/^\[build\.environment\]\s*$([\s\S]*?)(?=^\[)/m)?.[1] ?? "";
  const env = {};
  for (const line of section.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const netlifyEnv = netlifyBuildEnv(netlifyToml);
// The "demo"/"sample" copy scanner proves itself first (a quote in a regex literal, etc.).
const failures = [...demoWordSelfTest()];

if (netlifyEnv.PLATFORM_MODE !== "preview") {
  failures.push(`netlify.toml PLATFORM_MODE is "${netlifyEnv.PLATFORM_MODE}", expected "preview"`);
}
if (netlifyEnv.VITE_DEMO_CONTENT !== "false") {
  failures.push('netlify.toml must set VITE_DEMO_CONTENT = "false" for the preview site');
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "current-preview-build-"));
try {
  buildCurrent(outDir, netlifyEnv);
  const preview = bundleText(outDir);
  for (const m of markersIn(preview, [...DEMO_CONTROL_MARKERS, ...FIXTURE_MARKERS])) {
    failures.push(`preview build still contains "${m}"`);
  }
  for (const s of demoWordCopy(outDir)) {
    failures.push(`preview build shows "demo"/"sample" copy: ${s}`);
  }
  for (const m of markersIn(preview, SANDBOX_MARKERS)) {
    failures.push(`preview build contains the dev-only sandbox OTP banner ("${m}")`);
  }
  const headers = fs.readFileSync(path.join(outDir, "_headers"), "utf8");
  if (!headers.includes("X-Robots-Tag: noindex, nofollow, noarchive")) {
    failures.push("preview build's _headers lacks X-Robots-Tag: noindex, nofollow, noarchive");
  }
  failures.push(
    ...checkCurrentCspBuild(outDir, {
      apiOrigin: new URL(netlifyEnv.VITE_API_BASE_URL).origin,
      mediaOrigin: new URL(netlifyEnv.VITE_MEDIA_BASE_URL).origin,
      // As in check-current-production: a DSN in the environment (Netlify UI) adds Sentry's origin.
      sentryDsn: process.env.VITE_SENTRY_DSN ?? null,
    }).map((e) => `preview build: ${e}`),
  );

  // Guard on the guard: the same markers must be in a demo-content build.
  buildCurrent(outDir, { ...netlifyEnv, VITE_DEMO_CONTENT: "true" });
  const demo = bundleText(outDir);
  for (const m of markersIn(demo, [...DEMO_CONTROL_MARKERS, ...FIXTURE_MARKERS], {
    present: false,
  })) {
    failures.push(`self-check: demo-content build lacks "${m}", so its absence proves nothing`);
  }
  const demoCopy = demoWordCopy(outDir);
  if (demoCopy.length === 0) {
    failures.push(
      'self-check: the "demo"/"sample" copy scan finds nothing in a demo-content build',
    );
  }
  // The demo strip's and Member view's single-word "Demo" labels must count too.
  if (!demoCopy.includes("Demo")) {
    failures.push('self-check: the scan misses the demo build\'s single-word "Demo" label');
  }

  // Fail closed: demo content never builds into production, and a typo never builds at all.
  if (
    builds(outDir, {
      PLATFORM_MODE: "production",
      SITE_INDEXABLE: "false",
      VITE_API_BASE_URL: "https://api.current-preview-check.invalid",
      VITE_MEDIA_BASE_URL: "https://media.current-preview-check.invalid",
      VITE_DEMO_CONTENT: "true",
    })
  ) {
    failures.push("PLATFORM_MODE=production built with VITE_DEMO_CONTENT=true");
  }
  if (builds(outDir, { ...netlifyEnv, VITE_DEMO_CONTENT: "yes" })) {
    failures.push('VITE_DEMO_CONTENT="yes" built instead of failing');
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error("Current Guam preview build check failed:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  "Current Guam preview build check passed: no fixture content, demo controls, demo copy or sandbox banner; noindex and CSP kept; demo content refused in production.",
);
