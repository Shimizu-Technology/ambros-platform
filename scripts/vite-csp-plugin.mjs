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

/** Inserts or replaces the CSP line inside the `/*` block of a Netlify `_headers` file. */
export function upsertHeadersCsp(headersContent, cspValue) {
  const cspLine = `  Content-Security-Policy: ${cspValue}`;
  const lines = headersContent.split(/\r?\n/);
  const existingIndex = lines.findIndex((line) => /^\s*Content-Security-Policy\s*:/i.test(line));
  if (existingIndex !== -1) {
    lines[existingIndex] = cspLine;
    return lines.join("\n").replace(/\n*$/, "\n");
  }
  const wildcardIndex = lines.findIndex((line) => line.trim() === "/*");
  if (wildcardIndex === -1) return `/*\n${cspLine}\n${headersContent.trim()}\n`;
  let insertIndex = wildcardIndex + 1;
  while (insertIndex < lines.length) {
    const current = lines[insertIndex] ?? "";
    if (current.trim() === "" || !/^\s+/.test(current)) break;
    insertIndex += 1;
  }
  lines.splice(insertIndex, 0, cspLine);
  return lines.join("\n").replace(/\n*$/, "\n");
}

/** The `script-src` tokens of the CSP line in a `_headers` file. */
export function extractCspScriptSrcTokens(headersContent) {
  const cspMatch = headersContent.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im);
  if (!cspMatch?.[1]) return [];
  const scriptSrc = cspMatch[1]
    .split(";")
    .map((directive) => directive.trim())
    .find((directive) => /^script-src\s+/i.test(directive));
  if (!scriptSrc) return [];
  return scriptSrc
    .replace(/^script-src\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Register AFTER `createIndexabilityPlugin`, whose closeBundle writes dist/_headers first.
 * Both hooks are synchronous, so they run in registration order.
 */
export function createCspPlugin({ extraSources = {}, baseSources = {} } = {}) {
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
      fs.writeFileSync(headersPath, upsertHeadersCsp(existingHeaders, cspValue), "utf8");
    },
  };
}
