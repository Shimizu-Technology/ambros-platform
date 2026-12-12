import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyCurrentNoGate } from "./check-age-gate-build.mjs";
import { checkCurrentCspBuild } from "./check-current-csp.mjs";

/**
 * Builds apps/current with PLATFORM_MODE=production into a temp folder and checks that:
 *  - preview-only UI is compiled out: the sandbox OTP banner and every demo control (drop-state
 *    switch, member-view switch, demo scan shutter, ?as= / ?drop= preview links), and the
 *    fixture scan client, so a production claim can only go to the live API;
 *  - a production build without VITE_API_BASE_URL fails instead of building;
 *  - the CSP is present and strict (scripts/check-current-csp.mjs), with the API and media origins;
 *  - there is still no age gate.
 * As a guard on the guard, the same markers must be present in the preview build (apps/current/dist),
 * so a renamed string can't make this check pass by accident.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const previewDist = path.join(repoRoot, "apps/current/dist");
const API = "https://api.current-prod-check.invalid";
const MEDIA = "https://media.current-prod-check.invalid";

const PREVIEW_ONLY_MARKERS = [
  "sandbox-otp-banner",
  "Preview: no text is sent",
  "Fill it in",
  "demo-member-switch",
  "Member view",
  "demo-drop-state",
  "Demo: drop state",
  "scan-shutter",
  "Demo: tap to simulate a scan",
  "Demo: scan the same code again",
  'get("as")',
  "fixture-scan-client",
];

function bundleText(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js|html)$/.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  return files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
}

const failures = [];
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "current-production-build-"));
try {
  execFileSync(
    "pnpm",
    ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
    {
      cwd: repoRoot,
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        PLATFORM_MODE: "production",
        VITE_PLATFORM_MODE: "",
        SITE_INDEXABLE: "false",
        SITE_URL: "https://current-prod-check.invalid",
        VITE_API_BASE_URL: API,
        VITE_MEDIA_BASE_URL: MEDIA,
      },
    },
  );

  const prod = bundleText(outDir);
  for (const marker of PREVIEW_ONLY_MARKERS) {
    if (prod.includes(marker)) failures.push(`production build still contains "${marker}"`);
  }
  failures.push(
    ...checkCurrentCspBuild(outDir, {
      apiOrigin: API,
      mediaOrigin: MEDIA,
      sentryDsn: process.env.VITE_SENTRY_DSN ?? null,
    }),
  );
  failures.push(...verifyCurrentNoGate(outDir).errors.map((e) => `production build: ${e}`));

  if (fs.existsSync(path.join(previewDist, "index.html"))) {
    const preview = bundleText(previewDist);
    for (const marker of PREVIEW_ONLY_MARKERS) {
      if (!preview.includes(marker)) {
        failures.push(`self-check: preview build lacks "${marker}", so its absence proves nothing`);
      }
    }
  } else {
    failures.push("self-check: build apps/current in preview mode first (apps/current/dist)");
  }

  // Fail closed: an unknown mode such as "prod" must stop the build, not ship demo controls.
  let typoBuilt = true;
  try {
    execFileSync(
      "pnpm",
      ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
      {
        cwd: repoRoot,
        stdio: "ignore",
        env: {
          ...process.env,
          PLATFORM_MODE: "prod",
          VITE_PLATFORM_MODE: "",
          SITE_INDEXABLE: "false",
        },
      },
    );
  } catch {
    typoBuilt = false;
  }
  if (typoBuilt) failures.push('PLATFORM_MODE="prod" built instead of failing');

  // Fail closed: a production build with no API base must stop, not fall back to demo claims.
  let noApiBuilt = true;
  try {
    execFileSync(
      "pnpm",
      ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
      {
        cwd: repoRoot,
        stdio: "ignore",
        env: {
          ...process.env,
          PLATFORM_MODE: "production",
          VITE_PLATFORM_MODE: "",
          SITE_INDEXABLE: "false",
          SITE_URL: "https://current-prod-check.invalid",
          VITE_API_BASE_URL: "",
          VITE_MEDIA_BASE_URL: MEDIA,
        },
      },
    );
  } catch {
    noApiBuilt = false;
  }
  if (noApiBuilt) failures.push("PLATFORM_MODE=production built without VITE_API_BASE_URL");
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error("Current Guam production build check failed:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  "Current Guam production build check passed: no sandbox banner, demo controls or fixture claims, API base required, strict CSP, no age gate.",
);
