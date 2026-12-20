import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// The site's own source list (Node strips its types), so the check and the build can't drift.
import { ambrosCspSources } from "../apps/ambros/csp.ts";
import { parseCsp } from "./check-current-csp.mjs";
import {
  collectHtmlFiles,
  collectInlineScriptHashes,
  extractCspDirectiveTokens,
  extractCspScriptSrcTokens,
  sentryIngestOrigin,
  verifySentryConnectSrc,
} from "./vite-csp-plugin.mjs";

/**
 * apps/ambros build gate (p1.17, spec v8 §4.0). The Ambros site has no age gate, so this
 * replaces the Ambros half of check:age-gate (which now covers apps/current only):
 *
 * 1. dist/_headers carries a CSP whose script-src never allows inline script by keyword
 *    ('unsafe-inline', 'unsafe-eval', '*', 'data:'), and whose hash list is EXACTLY the
 *    set of inline <script> hashes in the built HTML: no missing hash, no stale hash.
 *    connect-src names Sentry's ingest origin exactly when the build has VITE_SENTRY_DSN (D-24).
 *    No directive allows a wildcard (`*`, `https:`, `http:`), and img-src and connect-src are
 *    exactly the origins apps/ambros/csp.ts names for the build's env (D-29).
 * 2. No built HTML or JS carries age-gate markup or state (#age-gate, #app[inert],
 *    data-age, the ambros_age cookie, "Reset age gate", "Verify age"), and no gated
 *    route shells (dist/brands/<division>/index.html) are emitted.
 *
 * Self-checks prove each rule fails on a tampered copy of the build.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const distDir = path.join(repoRoot, "apps/ambros/dist");

const FORBIDDEN_SCRIPT_SRC_TOKENS = ["'unsafe-inline'", "'unsafe-eval'", "*", "data:", "blob:"];
const WILDCARDS = ["*", "https:", "http:"];
const FORBIDDEN_HTML_PATTERNS = [
  [/\bid=["']age-gate["']/i, "#age-gate overlay"],
  [/<div\b[^>]*\bid=["']app["'][^>]*\binert\b/i, "#app[inert]"],
  [/\bdata-age=/i, "html[data-age] gate state"],
  [/ambros_age/i, "ambros_age cookie"],
  [/data-ag-reset|Reset age gate/i, '"Reset age gate" control'],
  [/Verify age/i, '"Verify age" row'],
];
const FORBIDDEN_BUNDLE_TOKENS = ["ambros_age", "Reset age gate", "Verify age to view", "age-gate"];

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

export function verifyAmbrosBuild(dir) {
  const errors = [];
  if (!fs.existsSync(dir)) return { errors: [`missing ${dir} (run the build first)`], html: 0 };

  const headersPath = path.join(dir, "_headers");
  const headers = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, "utf8") : "";
  if (!/^\s*Content-Security-Policy\s*:/im.test(headers)) {
    errors.push("dist/_headers has no Content-Security-Policy");
  }

  const tokens = extractCspScriptSrcTokens(headers);
  if (tokens.length === 0) errors.push("CSP has no script-src directive");
  if (!tokens.includes("'self'")) errors.push("CSP script-src is missing 'self'");
  for (const forbidden of FORBIDDEN_SCRIPT_SRC_TOKENS) {
    if (tokens.includes(forbidden)) errors.push(`CSP script-src must not allow ${forbidden}`);
  }

  const csp = parseCsp(headers) ?? {};
  for (const [directive, values] of Object.entries(csp)) {
    for (const token of values) {
      if (WILDCARDS.includes(token)) errors.push(`CSP ${directive} must not allow ${token}`);
    }
  }
  const expected = ambrosCspSources(process.env, {
    // Only the source lists are compared here; the build already enforced production's rules.
    platformMode: "preview",
    sentryOrigin: sentryIngestOrigin(process.env.VITE_SENTRY_DSN),
  }).baseSources;
  for (const directive of ["img-src", "connect-src"]) {
    const want = [...expected[directive]].sort().join(" ");
    const got = [...(csp[directive] ?? [])].sort().join(" ");
    if (want !== got) errors.push(`CSP ${directive} is "${got}", expected exactly "${want}"`);
  }

  errors.push(
    ...verifySentryConnectSrc(
      extractCspDirectiveTokens(headers, "connect-src"),
      process.env.VITE_SENTRY_DSN ?? null,
    ),
  );

  const cspHashes = new Set(tokens.filter((token) => token.startsWith("'sha256-")));
  const inlineHashes = new Set(collectInlineScriptHashes(dir));
  for (const hash of inlineHashes) {
    if (!cspHashes.has(hash)) errors.push(`inline <script> hash ${hash} is missing from the CSP`);
  }
  for (const hash of cspHashes) {
    if (!inlineHashes.has(hash)) errors.push(`stale CSP hash ${hash} matches no inline <script>`);
  }

  const htmlFiles = collectHtmlFiles(dir);
  if (htmlFiles.length === 0) errors.push("no built HTML files");
  for (const file of htmlFiles) {
    const rel = path.relative(dir, file);
    if (/^brands[\\/]/.test(rel)) errors.push(`gated route shell emitted: ${rel}`);
    const html = fs.readFileSync(file, "utf8");
    for (const [pattern, label] of FORBIDDEN_HTML_PATTERNS) {
      if (pattern.test(html)) errors.push(`${rel} contains ${label}`);
    }
  }

  for (const file of walk(dir, (f) => /\.(m?js|css)$/i.test(f))) {
    const content = fs.readFileSync(file, "utf8");
    for (const token of FORBIDDEN_BUNDLE_TOKENS) {
      if (content.includes(token)) {
        errors.push(`${path.relative(dir, file)} contains age-gate token "${token}"`);
      }
    }
  }

  return { errors, html: htmlFiles.length, inline: inlineHashes.size };
}

function withTamperedCopy(mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ambros-csp-check-"));
  try {
    fs.cpSync(distDir, tmp, { recursive: true });
    mutate(tmp);
    return verifyAmbrosBuild(tmp).errors;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const result = verifyAmbrosBuild(distDir);
  const failures = result.errors.map((error) => `apps/ambros: ${error}`);

  if (fs.existsSync(distDir)) {
    const selfChecks = [
      [
        "a stale CSP hash",
        (dir) => {
          const file = path.join(dir, "_headers");
          const stale = "'sha256-c3RhbGUtaGFzaC1mcm9tLWEtcmVtb3ZlZC1nYXRlLXNjcmlwdA=='";
          fs.writeFileSync(
            file,
            fs
              .readFileSync(file, "utf8")
              .replace("script-src 'self'", `script-src 'self' ${stale}`),
          );
        },
      ],
      [
        "an unhashed inline script",
        (dir) => {
          const file = path.join(dir, "index.html");
          fs.writeFileSync(
            file,
            fs.readFileSync(file, "utf8").replace("</body>", "<script>window.x=1</script></body>"),
          );
        },
      ],
      [
        "'unsafe-inline' in script-src",
        (dir) => {
          const file = path.join(dir, "_headers");
          fs.writeFileSync(
            file,
            fs
              .readFileSync(file, "utf8")
              .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
          );
        },
      ],
      [
        "a Sentry origin the build's DSN doesn't name",
        (dir) => {
          const file = path.join(dir, "_headers");
          fs.writeFileSync(
            file,
            fs
              .readFileSync(file, "utf8")
              .replace("connect-src 'self'", "connect-src 'self' https://o9.ingest.sentry.invalid"),
          );
        },
      ],
      [
        "a wildcard https: in img-src",
        (dir) => {
          const file = path.join(dir, "_headers");
          fs.writeFileSync(
            file,
            fs.readFileSync(file, "utf8").replace("img-src 'self'", "img-src 'self' https:"),
          );
        },
      ],
      [
        "an origin in connect-src the site doesn't use",
        (dir) => {
          const file = path.join(dir, "_headers");
          fs.writeFileSync(
            file,
            fs
              .readFileSync(file, "utf8")
              .replace("connect-src 'self'", "connect-src 'self' https://elsewhere.invalid"),
          );
        },
      ],
      [
        "gate markup",
        (dir) => {
          const file = path.join(dir, "index.html");
          fs.writeFileSync(
            file,
            fs.readFileSync(file, "utf8").replace('<div id="app"', '<div id="app" inert'),
          );
        },
      ],
      [
        "a gated route shell",
        (dir) => {
          fs.mkdirSync(path.join(dir, "brands/beer"), { recursive: true });
          fs.copyFileSync(path.join(dir, "index.html"), path.join(dir, "brands/beer/index.html"));
        },
      ],
    ];
    for (const [label, mutate] of selfChecks) {
      if (withTamperedCopy(mutate).length === 0) {
        failures.push(`self-check failed: ${label} did not fail verification`);
      }
    }
  }

  if (failures.length > 0) {
    console.error("Ambros CSP & no-gate verification failed:");
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log(
    `Ambros CSP & no-gate verification passed: ${result.html} HTML files, ${result.inline} inline script hashes, no age-gate markup.`,
  );
}

main();
