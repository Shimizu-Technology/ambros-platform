import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Shared by scripts/check-current-production.mjs and scripts/check-current-preview.mjs: the
 * strings that prove demo content or preview-only UI made it into a Current Guam build, and a
 * helper that builds apps/current into a folder with a given environment.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, "..");

/**
 * Demo controls (`__DEMO_CONTENT__`): the drop-state strip, the Member view switch, the ?as= and
 * ?drop= links, the fixture scan client, the simulated scan shutter and its "scan again" link,
 * and the footer's demo-data note. Off in the preview and production builds.
 */
export const DEMO_CONTROL_MARKERS = [
  "demo-member-switch",
  "Member view",
  "demo-drop-state",
  "Demo: drop state",
  "scan-shutter",
  "Demo: tap to simulate a scan",
  "Demo: scan the same code again",
  'get("as")',
  "fixture-scan-client",
  "demo-data-label",
];

/** Copy that only exists in src/data/fixtures.ts: the fixture drop, past drops, events, catalog. */
export const FIXTURE_MARKERS = [
  "The Fōkai",
  "Red camo beach gear, made for Guam",
  "Gone in 2 days",
  "Promo team night",
  "Oak & Smoke at Beans & Barrels",
  "Super Bowl LXI Flyaway",
  "Budweiser 10′ × 10′ Canopy",
];

/** The preview's sandbox OTP banner (PLATFORM_MODE=preview infrastructure, not demo content). */
export const SANDBOX_MARKERS = ["sandbox-otp-banner", "Preview: no text is sent", "Fill it in"];

export function bundleText(dir) {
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

/** Builds apps/current into `outDir`. Throws when the build fails; `quiet` hides its stderr. */
export function buildCurrent(outDir, env, { quiet = false } = {}) {
  execFileSync(
    "pnpm",
    ["--filter", "@ambros/current", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"],
    {
      cwd: repoRoot,
      stdio: quiet ? "ignore" : ["ignore", "ignore", "inherit"],
      env: { ...process.env, VITE_PLATFORM_MODE: "", VITE_DEMO_CONTENT: "", ...env },
    },
  );
}

/** True when the build succeeds (for the fail-closed cases). */
export function builds(outDir, env) {
  try {
    buildCurrent(outDir, env, { quiet: true });
    return true;
  } catch {
    return false;
  }
}

/** The markers from `markers` found in (or, with `present`, missing from) `text`. */
export function markersIn(text, markers, { present = true } = {}) {
  return markers.filter((m) => text.includes(m) === present);
}
