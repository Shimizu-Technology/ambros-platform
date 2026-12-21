import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  collectHtmlFiles,
  collectInlineScriptHashes,
  verifySentryConnectSrc,
} from "./vite-csp-plugin.mjs";

/**
 * apps/current CSP gate (p2.01). Rewards keeps the refresh token in an HttpOnly cookie and
 * the access token in memory. dist/_headers must carry a CSP where:
 *  - script-src is 'self', Turnstile and exactly the inline-script hashes (no keyword escapes);
 *  - img-src and connect-src name their origins (no `https:` or `*` wildcards);
 *  - object-src 'none', base-uri 'self', frame-ancestors 'none'; frame-src allows Turnstile;
 *  - no directive allows 'unsafe-eval' or 'wasm-unsafe-eval' (the Scan tab's QR decoder is
 *    BarcodeDetector or jsQR, plain JS, so it needs neither);
 *  - Permissions-Policy is exactly camera=(self): the Scan tab's in-app camera, never other origins.
 *  - connect-src names Sentry's ingest origin exactly when the build has VITE_SENTRY_DSN (D-24).
 * Self-checks prove each rule fails on a tampered copy.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const TURNSTILE = "https://challenges.cloudflare.com";
const WILDCARDS = ["*", "https:", "http:", "data:", "blob:"];
const FORBIDDEN_SCRIPT_TOKENS = ["'unsafe-inline'", "'unsafe-eval'", ...WILDCARDS];
const EVAL_TOKENS = ["'unsafe-eval'", "'wasm-unsafe-eval'"];
const CAMERA_POLICY = "camera=(self)";

export function parsePermissionsPolicy(headers) {
  return headers.match(/^\s*Permissions-Policy\s*:\s*(.+)$/im)?.[1]?.trim() ?? null;
}

export function parseCsp(headers) {
  const match = headers.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im);
  if (!match?.[1]) return null;
  const directives = {};
  for (const part of match[1].split(";")) {
    const [name, ...tokens] = part.trim().split(/\s+/);
    if (name) directives[name.toLowerCase()] = tokens;
  }
  return directives;
}

const originOf = (value) => {
  try {
    return value ? new URL(value).origin : null;
  } catch {
    return null;
  }
};

export function verifyCurrentCsp(
  dir,
  { apiOrigin = null, mediaOrigin = null, sentryDsn = null } = {},
) {
  const errors = [];
  const headersPath = path.join(dir, "_headers");
  const headers = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, "utf8") : "";
  const csp = parseCsp(headers);
  if (!csp) return ["dist/_headers has no Content-Security-Policy"];

  if (csp["form-action"]?.join(" ") !== "'self'") errors.push("form-action must be 'self' only");
  const has = (d, token) => (csp[d] ?? []).includes(token);
  const script = csp["script-src"] ?? [];
  if (!has("script-src", "'self'")) errors.push("script-src is missing 'self'");
  if (!has("script-src", TURNSTILE)) errors.push("script-src is missing Turnstile");
  for (const token of FORBIDDEN_SCRIPT_TOKENS) {
    if (script.includes(token)) errors.push(`script-src must not allow ${token}`);
  }
  const cspHashes = new Set(script.filter((t) => t.startsWith("'sha256-")));
  const inlineHashes = new Set(collectInlineScriptHashes(dir));
  for (const h of inlineHashes) if (!cspHashes.has(h)) errors.push(`inline script ${h} not in CSP`);
  for (const h of cspHashes) if (!inlineHashes.has(h)) errors.push(`stale CSP hash ${h}`);

  for (const [d, tokens] of Object.entries(csp)) {
    for (const token of EVAL_TOKENS)
      if (tokens.includes(token)) errors.push(`${d} allows ${token}`);
  }
  const permissions = parsePermissionsPolicy(headers);
  if (permissions !== CAMERA_POLICY) {
    errors.push(`Permissions-Policy must be ${CAMERA_POLICY} (got ${permissions ?? "none"})`);
  }

  if (!has("object-src", "'none'")) errors.push("object-src must be 'none'");
  if (!has("base-uri", "'self'")) errors.push("base-uri must be 'self'");
  if (!has("frame-ancestors", "'none'")) errors.push("frame-ancestors must be 'none'");
  if (!has("frame-src", TURNSTILE)) errors.push("frame-src is missing Turnstile");
  if (!has("connect-src", TURNSTILE)) errors.push("connect-src is missing Turnstile");
  for (const d of ["connect-src", "img-src", "default-src"]) {
    for (const token of ["*", "https:", "http:"]) {
      if (has(d, token)) errors.push(`${d} must name origins, not ${token}`);
    }
  }
  if (apiOrigin && !has("connect-src", apiOrigin))
    errors.push(`connect-src is missing ${apiOrigin}`);
  if (mediaOrigin && !has("img-src", mediaOrigin)) errors.push(`img-src is missing ${mediaOrigin}`);
  errors.push(...verifySentryConnectSrc(csp["connect-src"] ?? [], sentryDsn));
  if (collectHtmlFiles(dir).length === 0) errors.push("no built HTML files");
  return errors;
}

function tamper(distDir, mutate, expected) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "current-csp-check-"));
  try {
    fs.cpSync(distDir, tmp, { recursive: true });
    mutate(tmp);
    return verifyCurrentCsp(tmp, expected);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const editHeaders = (dir, fn) => {
  const file = path.join(dir, "_headers");
  fs.writeFileSync(file, fn(fs.readFileSync(file, "utf8")));
};

/** Runs the check (and its self-checks) on a built dist; returns failure strings. */
export function checkCurrentCspBuild(distDir, expected = {}) {
  const failures = verifyCurrentCsp(distDir, expected).map((e) => `apps/current: ${e}`);
  if (!fs.existsSync(path.join(distDir, "_headers"))) return failures;
  const selfChecks = [
    [
      "'unsafe-inline' in script-src",
      (d) =>
        editHeaders(d, (h) => h.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")),
    ],
    [
      "a wildcard connect-src",
      (d) => editHeaders(d, (h) => h.replace("connect-src 'self'", "connect-src 'self' https:")),
    ],
    [
      "a Sentry origin the build's DSN doesn't name",
      (d) =>
        editHeaders(d, (h) =>
          h.replace("connect-src 'self'", "connect-src 'self' https://o9.ingest.sentry.invalid"),
        ),
    ],
    [
      "a missing frame-ancestors",
      (d) => editHeaders(d, (h) => h.replace(/; frame-ancestors 'none'/, "")),
    ],
    [
      "an unhashed inline script",
      (d) => {
        const file = path.join(d, "index.html");
        fs.writeFileSync(
          file,
          fs.readFileSync(file, "utf8").replace("</body>", "<script>window.x=1</script></body>"),
        );
      },
    ],
    [
      "'wasm-unsafe-eval' in script-src",
      (d) =>
        editHeaders(d, (h) =>
          h.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'"),
        ),
    ],
    [
      "'unsafe-eval' in default-src",
      (d) =>
        editHeaders(d, (h) => h.replace("default-src 'self'", "default-src 'self' 'unsafe-eval'")),
    ],
    [
      "a camera open to every origin",
      (d) => editHeaders(d, (h) => h.replace("camera=(self)", "camera=*")),
    ],
    [
      "no CSP at all",
      (d) => editHeaders(d, (h) => h.replace(/^\s*Content-Security-Policy:.*$/m, "")),
    ],
  ];
  for (const [label, mutate] of selfChecks) {
    if (tamper(distDir, mutate, expected).length === 0) {
      failures.push(`self-check failed: ${label} did not fail verification`);
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const distDir = path.join(repoRoot, "apps/current/dist");
  const expected = {
    apiOrigin: originOf(process.env.VITE_API_BASE_URL),
    mediaOrigin: originOf(process.env.VITE_MEDIA_BASE_URL),
    sentryDsn: process.env.VITE_SENTRY_DSN ?? null,
  };
  const failures = checkCurrentCspBuild(distDir, expected);
  if (failures.length > 0) {
    console.error("Current Guam CSP verification failed:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    "Current Guam CSP verification passed (named origins, no inline-script or eval keywords, camera=(self)).",
  );
}
