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
 * the footer's demo-data note, and the demo raffle and booking notes. Off in the preview and
 * production builds.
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
  "Demo booking: no text or email is sent",
  "Demo — Official Rules",
  " (demo date)",
  "Draw dates are demo dates",
];

/**
 * Copy that only exists for fixtures: the fixture drop (and its item sheet line), past drops,
 * events, catalog, and the invented pickup windows (real ones come from the API).
 */
export const FIXTURE_MARKERS = [
  "Red camo, double canopy",
  "1 – 3 PM",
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

/**
 * User-visible strings that say "demo" or "sample" and are allowed anyway, with why. Leon's rule:
 * no on-page demo or sample labels; content is real or a tagged record from the API.
 */
export const DEMO_WORD_ALLOWED = [
  // lib/rewardsApi.ts: the preview API's sandbox refusing a phone number (preview infrastructure,
  // like the sandbox OTP banner; a production API never sends sandbox_number_not_allowed).
  "This preview only accepts the reserved demo numbers.",
];

/**
 * String literals in the bundle's scripts that say "demo" or "sample" as a word, in prose (with a
 * space, so `kind:"demo"` doesn't count; a hyphenated class name such as "demo-note pad" doesn't
 * either), minus the allowed ones.
 */
export function demoWordCopy(dir) {
  const scripts = bundleText(dir, /\.m?js$/);
  const literals =
    scripts.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];
  const hits = literals.filter(
    (s) =>
      /(?<![-\w])(demo|sample)(?![-\w])/i.test(s) &&
      /\s/.test(s) &&
      !DEMO_WORD_ALLOWED.some((a) => s.includes(a)),
  );
  return [...new Set(hits)].map((s) => (s.length > 120 ? `${s.slice(0, 120)}…` : s));
}

export function bundleText(dir, pattern = /\.(m?js|html)$/) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (pattern.test(e.name)) files.push(p);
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
