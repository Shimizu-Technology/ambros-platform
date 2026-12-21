import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Build-time Content-Security-Policy for a static Vite app (apps/ambros since p1.17, when the
 * Ambros age gate and its plugin were removed). Inline scripts are never allowed by keyword:
 * `script-src` lists 'self', any explicit extra hosts and the exact sha256 hash of every
 * inline <script> the build actually emits, so a stale or missing hash is a build-check failure
 * (scripts/check-ambros-csp.mjs). Self-contained on purpose: Ambros no longer depends on
 * packages/age-gate.
 */

const SCRIPT_TAG_REGEX = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SRC_ATTR_REGEX = /\bsrc\s*=/i;
const TYPE_ATTR_REGEX = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const NON_EXECUTABLE_SCRIPT_TYPES = new Set([
  "application/ld+json",
  "application/json",
  "importmap",
  "speculationrules",
]);

export function computeScriptSha256(scriptContent) {
  const digest = crypto.createHash("sha256").update(scriptContent, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

/** Executable inline <script> bodies (skips src= scripts and JSON data blocks). */
export function extractInlineScripts(html) {
  const scripts = [];
  SCRIPT_TAG_REGEX.lastIndex = 0;
  let match;
  while ((match = SCRIPT_TAG_REGEX.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (SRC_ATTR_REGEX.test(attrs)) continue;
    const typeMatch = attrs.match(TYPE_ATTR_REGEX);
    const scriptType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? "")
      .trim()
      .toLowerCase();
    if (scriptType && NON_EXECUTABLE_SCRIPT_TYPES.has(scriptType)) continue;
    if (body.length === 0) continue;
    scripts.push(body);
  }
  return scripts;
}

export function collectHtmlFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectHtmlFiles(fullPath));
    else if (entry.isFile() && entry.name.endsWith(".html")) results.push(fullPath);
  }
  return results;
}

/** Every inline-script hash across the built HTML files, sorted and de-duplicated. */
export function collectInlineScriptHashes(distDir) {
  const hashes = new Set();
  for (const htmlFile of collectHtmlFiles(distDir)) {
    for (const body of extractInlineScripts(fs.readFileSync(htmlFile, "utf8"))) {
      hashes.add(computeScriptSha256(body));
    }
  }
  return Array.from(hashes).sort();
}

/**
 * `baseSources` replaces a directive's default list outright (apps/current narrows img-src and
 * connect-src to named origins); `extraSources` then adds to it.
 */
export function buildCspHeaderValue(scriptHashes, extraSources = {}, baseSources = {}) {
  const directives = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...Array.from(new Set(scriptHashes)).sort()],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "https:"],
    "object-src": ["'none'"],
    "form-action": ["'self'"],
    "base-uri": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  for (const [directive, sources] of Object.entries(baseSources)) {
    // script-src always keeps 'self' plus the exact inline-script hashes; it can only be extended.
    if (directive === "script-src") {
      throw new Error("baseSources cannot replace script-src; use extraSources to add to it.");
    }
    directives[directive] = [...sources];
  }
  for (const [directive, sources] of Object.entries(extraSources)) {
    const tokens = directives[directive] ?? ["'self'"];
    for (const source of sources ?? []) {
      if (source && !tokens.includes(source)) tokens.push(source);
    }
    directives[directive] = tokens;
  }
  return Object.entries(directives)
    .map(([key, tokens]) => `${key} ${tokens.join(" ")}`)
    .join("; ");
}

/** Inserts or replaces one header line inside the `/*` block of a Netlify `_headers` file. */
export function upsertHeadersLine(headersContent, name, value) {
  const line = `  ${name}: ${value}`;
  const lines = headersContent.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*${name.replace(/[-]/g, "\\-")}\\s*:`, "i");
  const existingIndex = lines.findIndex((current) => pattern.test(current));
  if (existingIndex !== -1) {
    lines[existingIndex] = line;
    return lines.join("\n").replace(/\n*$/, "\n");
  }
  const wildcardIndex = lines.findIndex((current) => current.trim() === "/*");
  if (wildcardIndex === -1) return `/*\n${line}\n${headersContent.trim()}\n`;
  let insertIndex = wildcardIndex + 1;
  while (insertIndex < lines.length) {
    const current = lines[insertIndex] ?? "";
    if (current.trim() === "" || !/^\s+/.test(current)) break;
    insertIndex += 1;
  }
  lines.splice(insertIndex, 0, line);
  return lines.join("\n").replace(/\n*$/, "\n");
}

/** Inserts or replaces the CSP line inside the `/*` block of a Netlify `_headers` file. */
export function upsertHeadersCsp(headersContent, cspValue) {
  return upsertHeadersLine(headersContent, "Content-Security-Policy", cspValue);
}

/** The tokens of one directive of the CSP line in a `_headers` file. */
export function extractCspDirectiveTokens(headersContent, directive) {
  const cspMatch = headersContent.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im);
  if (!cspMatch?.[1]) return [];
  const found = cspMatch[1]
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.toLowerCase().startsWith(`${directive} `));
  if (!found) return [];
  return found.slice(directive.length).split(/\s+/).filter(Boolean);
}

/** The `script-src` tokens of the CSP line in a `_headers` file. */
export function extractCspScriptSrcTokens(headersContent) {
  return extractCspDirectiveTokens(headersContent, "script-src");
}

/**
 * Error tracking (D-24): the origin a Sentry DSN sends events to
 * ("https://key@o1.ingest.us.sentry.io/2" gives "https://o1.ingest.us.sentry.io"), or null when no
 * DSN is set. Each app adds it to connect-src only when its build has VITE_SENTRY_DSN.
 */
export function sentryIngestOrigin(dsn) {
  const value = (dsn ?? "").trim();
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VITE_SENTRY_DSN is not a valid URL.");
  }
  if (url.protocol !== "https:") throw new Error("VITE_SENTRY_DSN must be an https URL.");
  return url.origin;
}

/**
 * The CSP check for that origin: connect-src names the build's Sentry ingest origin when it has
 * a DSN, and names no Sentry host at all when it doesn't. Returns error strings.
 */
export function verifySentryConnectSrc(connectTokens, dsn) {
  const expected = sentryIngestOrigin(dsn);
  const sentryTokens = connectTokens.filter((token) => /sentry/i.test(token));
  if (expected) {
    if (!connectTokens.includes(expected)) return [`connect-src is missing Sentry ${expected}`];
    const extra = sentryTokens.filter((token) => token !== expected);
    return extra.length ? [`connect-src has another Sentry origin: ${extra.join(" ")}`] : [];
  }
  return sentryTokens.length
    ? [`connect-src names Sentry (${sentryTokens.join(" ")}) but the build has no VITE_SENTRY_DSN`]
    : [];
}

/**
 * Register AFTER `createIndexabilityPlugin`, whose closeBundle writes dist/_headers first.
 * Both hooks are synchronous, so they run in registration order. `extraHeaders` adds more lines to
 * the same `/*` block (apps/admin's X-Frame-Options).
 */
export function createCspPlugin({ extraSources = {}, baseSources = {}, extraHeaders = {} } = {}) {
  let outDir = "dist";
  return {
    name: "static-csp-headers",
    apply: "build",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;
      const headersPath = path.join(outDir, "_headers");
      const existingHeaders = fs.existsSync(headersPath)
        ? fs.readFileSync(headersPath, "utf8")
        : "/*\n  X-Content-Type-Options: nosniff\n";
      const cspValue = buildCspHeaderValue(
        collectInlineScriptHashes(outDir),
        extraSources,
        baseSources,
      );
      let headers = upsertHeadersCsp(existingHeaders, cspValue);
      for (const [name, value] of Object.entries(extraHeaders)) {
        headers = upsertHeadersLine(headers, name, value);
      }
      fs.writeFileSync(headersPath, headers, "utf8");
    },
  };
}
