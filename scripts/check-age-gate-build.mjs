import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * apps/current build gate (p2.01, spec v9 §4.0b). Current Guam has no site-wide age gate:
 * browsing is open on every route and the 21+ check happens once, on the server, at Rewards Join.
 * This replaces the old gate CSP/prerender check and asserts the opposite:
 *
 * 1. No built HTML or JS carries age-gate markup or state (#age-gate, #app[inert], data-age,
 *    the cg_age cookie, the gate bootstrap, "Reset age gate", "Verify age").
 * 2. apps/current does not depend on @ambros/age-gate (the package stays in the repo, unused).
 *
 * Self-checks prove each rule fails on a tampered copy of the build.
 * Ambros has its own no-gate check in scripts/check-ambros-csp.mjs.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const appDir = path.join(repoRoot, "apps/current");
const distDir = path.join(appDir, "dist");

const FORBIDDEN_HTML_PATTERNS = [
  [/\bid=["']age-gate["']/i, "#age-gate overlay"],
  [/<div\b[^>]*\bid=["']app["'][^>]*\binert\b/i, "#app[inert]"],
  [/\bdata-age=/i, "html[data-age] gate state"],
  [/\bcg_age\b/i, "cg_age cookie"],
  [/agAttached/, "gate bootstrap script"],
  [/data-ag-reset|Reset age gate/i, '"Reset age gate" control'],
  [/Verify age/i, '"Verify age" prompt'],
];
const FORBIDDEN_BUNDLE_TOKENS = [
  "cg_age",
  "Reset age gate",
  "data-ag-reset",
  "agAttached",
  "attachAgeGate",
];

function walk(dir, predicate) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walk(fullPath, predicate));
    else if (entry.isFile() && predicate(fullPath)) results.push(fullPath);
  }
  return results;
}

export function verifyCurrentNoGate(dir) {
  const errors = [];
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    return {
      errors: [`missing ${path.join(dir, "index.html")} (run the build first)`],
      html: 0,
      js: 0,
    };
  }
  const htmlFiles = walk(dir, (f) => f.endsWith(".html"));
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, "utf8");
    for (const [pattern, label] of FORBIDDEN_HTML_PATTERNS) {
      if (pattern.test(html)) errors.push(`${path.relative(dir, file)} contains ${label}`);
    }
  }
  const jsFiles = walk(dir, (f) => f.endsWith(".js"));
  for (const file of jsFiles) {
    const js = fs.readFileSync(file, "utf8");
    for (const token of FORBIDDEN_BUNDLE_TOKENS) {
      if (js.includes(token)) errors.push(`${path.relative(dir, file)} contains "${token}"`);
    }
  }
  return { errors, html: htmlFiles.length, js: jsFiles.length };
}

function main() {
  const failures = [];

  const result = verifyCurrentNoGate(distDir);
  failures.push(...result.errors.map((e) => `apps/current/dist: ${e}`));

  const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (deps["@ambros/age-gate"])
    failures.push("apps/current/package.json still depends on @ambros/age-gate");

  // Self-checks: a build with a gate overlay, an inert #app or a gate cookie in the bundle must fail.
  if (fs.existsSync(distDir)) {
    const tampers = [
      // <body> carries attributes (class="cg-cards" scopes the shared Rewards cards' styles).
      ["index.html", (s) => s.replace(/<body([^>]*)>/, '<body$1><div id="age-gate"></div>')],
      ["index.html", (s) => s.replace('<div id="app">', '<div id="app" inert>')],
    ];
    const js = walk(distDir, (f) => f.endsWith(".js"))[0];
    if (js)
      tampers.push([path.relative(distDir, js), (s) => `${s}\ndocument.cookie="cg_age=v1.ok";`]);
    for (const [file, mutate] of tampers) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "current-no-gate-"));
      try {
        fs.cpSync(distDir, tmp, { recursive: true });
        const target = path.join(tmp, file);
        fs.writeFileSync(target, mutate(fs.readFileSync(target, "utf8")), "utf8");
        if (verifyCurrentNoGate(tmp).errors.length === 0) {
          failures.push(
            `Self-check failed: a tampered ${file} with gate markup passed verification.`,
          );
        }
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  }

  if (failures.length > 0) {
    console.error("Current Guam no-gate verification failed:");
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }

  console.log(
    `Current Guam no-gate verification passed: ${result.html} HTML and ${result.js} JS files carry no age gate (spec v9 §4.0b).`,
  );
}

// Run only as a script, so other checks can import verifyCurrentNoGate.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
