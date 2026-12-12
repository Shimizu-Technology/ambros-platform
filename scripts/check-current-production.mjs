import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyCurrentNoGate } from "./check-age-gate-build.mjs";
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
 * Builds apps/current with PLATFORM_MODE=production into a temp folder and checks that:
 *  - the sandbox OTP banner is in NO build, preview or production: it is for `vite dev` only
 *    (VITE_SHOW_SANDBOX_OTP), so members always read their code from the text or email;
 *  - preview-only UI is compiled out: every demo control (drop-state switch, member-view switch,
 *    demo scan shutter, ?as= / ?drop= preview links), the fixture scan client, and the fixture
 *    content (scripts/current-build-markers.mjs), so a production claim can only go to the live API;
 *  - a production build without VITE_API_BASE_URL fails instead of building;
 *  - the CSP is present and strict (scripts/check-current-csp.mjs), with the API and media origins;
 *  - there is still no age gate.
 * As a guard on the guard, the preview-only markers must be present in a preview build with demo
 * content on (VITE_DEMO_CONTENT=true), and the dev-only banner markers in JoinFlow's source, so a
 * renamed string can't make this check pass by accident. That demo build must still have no
 * banner. `pnpm check:current-preview` checks the preview site's own build (demo content off).
 */

const API = "https://api.current-prod-check.invalid";
const MEDIA = "https://media.current-prod-check.invalid";

// The sandbox OTP banner: `vite dev` only (VITE_SHOW_SANDBOX_OTP), in no build at all.
const DEV_ONLY_MARKERS = SANDBOX_MARKERS;
const DEV_ONLY_SOURCE = path.join(repoRoot, "apps/current/src/flows/JoinFlow.tsx");
const PREVIEW_ONLY_MARKERS = [...DEMO_CONTROL_MARKERS, ...FIXTURE_MARKERS];

// The "demo"/"sample" copy scanner proves itself first (a quote in a regex literal, etc.).
const failures = [...demoWordSelfTest()];
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "current-production-build-"));
try {
  buildCurrent(outDir, {
    PLATFORM_MODE: "production",
    SITE_INDEXABLE: "false",
    SITE_URL: "https://current-prod-check.invalid",
    VITE_API_BASE_URL: API,
    VITE_MEDIA_BASE_URL: MEDIA,
  });

  const prod = bundleText(outDir);
  for (const marker of markersIn(prod, [...DEV_ONLY_MARKERS, ...PREVIEW_ONLY_MARKERS])) {
    failures.push(`production build still contains "${marker}"`);
  }
  for (const s of demoWordCopy(outDir)) {
    failures.push(`production build shows "demo"/"sample" copy: ${s}`);
  }
  failures.push(
    ...checkCurrentCspBuild(outDir, {
      apiOrigin: API,
      mediaOrigin: MEDIA,
      sentryDsn: process.env.VITE_SENTRY_DSN ?? null,
    }),
  );
  failures.push(...verifyCurrentNoGate(outDir).errors.map((e) => `production build: ${e}`));

  const devSource = fs.readFileSync(DEV_ONLY_SOURCE, "utf8");
  for (const marker of markersIn(devSource, DEV_ONLY_MARKERS, { present: false })) {
    failures.push(`self-check: JoinFlow.tsx lacks "${marker}", so its absence proves nothing`);
  }

  // The guard on the guard runs after the production build's own checks (same folder).
  buildCurrent(outDir, {
    PLATFORM_MODE: "preview",
    SITE_INDEXABLE: "false",
    VITE_API_BASE_URL: API,
    VITE_MEDIA_BASE_URL: MEDIA,
    VITE_DEMO_CONTENT: "true",
  });
  const demo = bundleText(outDir);
  for (const marker of markersIn(demo, PREVIEW_ONLY_MARKERS, { present: false })) {
    failures.push(
      `self-check: demo preview build lacks "${marker}", so its absence proves nothing`,
    );
  }
  for (const marker of markersIn(demo, DEV_ONLY_MARKERS)) {
    failures.push(`demo preview build contains the dev-only "${marker}"`);
  }

  // Fail closed: an unknown mode such as "prod" must stop the build, not ship demo controls.
  if (builds(outDir, { PLATFORM_MODE: "prod", SITE_INDEXABLE: "false" })) {
    failures.push('PLATFORM_MODE="prod" built instead of failing');
  }

  // Fail closed: a production build with no API base must stop, not fall back to demo claims.
  if (
    builds(outDir, {
      PLATFORM_MODE: "production",
      SITE_INDEXABLE: "false",
      SITE_URL: "https://current-prod-check.invalid",
      VITE_API_BASE_URL: "",
      VITE_MEDIA_BASE_URL: MEDIA,
    })
  ) {
    failures.push("PLATFORM_MODE=production built without VITE_API_BASE_URL");
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error("Current Guam production build check failed:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  "Current Guam production build check passed: no sandbox banner, demo controls, fixture content or fixture claims, API base required, strict CSP, no age gate.",
);
