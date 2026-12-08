import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SCRIPT_TAG_REGEX = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SRC_ATTR_REGEX = /\bsrc\s*=/i;
const TYPE_ATTR_REGEX = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

const NON_EXECUTABLE_SCRIPT_TYPES = new Set([
  "application/ld+json",
  "application/json",
  "importmap",
  "speculationrules",
]);

export const PRODUCTION_FORBIDDEN_TOKENS = [
  "Reset age gate",
  "data-ag-reset",
  "SANDBOX_OTP_ALLOWLIST",
  "preview-otp-helper",
] as const;

export function computeScriptSha256(scriptContent: string): string {
  const digest = crypto.createHash("sha256").update(scriptContent, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

export interface InlineScriptMatch {
  body: string;
  index: number;
}

/**
 * Extracts executable inline `<script>` bodies with their character offsets.
 * Skips external scripts (`src=...`) and non-executable JSON/LD data blocks.
 */
export function extractInlineScriptsWithPositions(html: string): InlineScriptMatch[] {
  const scripts: InlineScriptMatch[] = [];
  SCRIPT_TAG_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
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

    scripts.push({ body, index: match.index });
  }

  return scripts;
}

/**
 * Extracts executable inline `<script>` bodies from an HTML document.
 * Skips external scripts (`src=...`) and non-executable JSON/LD data blocks.
 */
export function extractInlineScripts(html: string): string[] {
  return extractInlineScriptsWithPositions(html).map((entry) => entry.body);
}

export function computeHtmlScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  for (const body of extractInlineScripts(html)) {
    hashes.add(computeScriptSha256(body));
  }
  return Array.from(hashes).sort();
}

export function buildCspHeaderValue(
  scriptHashes: string[],
  overrides: Partial<Record<string, string>> = {},
  extraSources: Partial<Record<string, string[]>> = {},
): string {
  const uniqueHashes = Array.from(new Set(scriptHashes)).sort();
  const scriptSrc = ["'self'", ...uniqueHashes].join(" ");

  const directives: Record<string, string> = {
    "default-src": "'self'",
    "script-src": scriptSrc,
    "style-src": "'self' 'unsafe-inline'",
    "img-src": "'self' data: https:",
    "font-src": "'self' data:",
    "connect-src": "'self' https:",
    "object-src": "'none'",
    "base-uri": "'self'",
    "frame-ancestors": "'none'",
    ...overrides,
  };

  for (const [directive, sources] of Object.entries(extraSources)) {
    if (!sources || sources.length === 0) continue;
    const existingTokens = (directives[directive] ?? "'self'").split(/\s+/).filter(Boolean);
    for (const source of sources) {
      if (source && !existingTokens.includes(source)) {
        existingTokens.push(source);
      }
    }
    directives[directive] = existingTokens.join(" ");
  }

  return Object.entries(directives)
    .map(([key, value]) => `${key} ${value}`)
    .join("; ");
}

/**
 * Inserts or updates the `Content-Security-Policy` header inside the `/*` rule
 * of a Netlify `_headers` file while preserving existing headers.
 */
export function upsertHeadersCsp(headersContent: string, cspValue: string): string {
  const cspLine = `  Content-Security-Policy: ${cspValue}`;
  const lines = headersContent.split(/\r?\n/);

  const existingIndex = lines.findIndex((line) => /^\s*Content-Security-Policy\s*:/i.test(line));
  if (existingIndex !== -1) {
    lines[existingIndex] = cspLine;
    return lines.join("\n").replace(/\n*$/, "\n");
  }

  const wildcardIndex = lines.findIndex((line) => line.trim() === "/*");
  if (wildcardIndex === -1) {
    return `/*\n${cspLine}\n${headersContent.trim()}\n`;
  }

  let insertIndex = wildcardIndex + 1;
  while (insertIndex < lines.length) {
    const current = lines[insertIndex] ?? "";
    if (current.trim() === "" || !/^\s+/.test(current)) break;
    insertIndex += 1;
  }

  lines.splice(insertIndex, 0, cspLine);
  return lines.join("\n").replace(/\n*$/, "\n");
}

function walkFiles(dir: string, predicate: (filePath: string) => boolean): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, predicate));
    } else if (entry.isFile() && predicate(fullPath)) {
      results.push(fullPath);
    }
  }

  return results;
}

export function extractCspScriptSrcTokens(headersContent: string): string[] {
  const cspMatch = headersContent.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im);
  if (!cspMatch || !cspMatch[1]) return [];

  const directives = cspMatch[1].split(";").map((d) => d.trim());
  const scriptSrc = directives.find((d) => /^script-src\s+/i.test(d));
  if (!scriptSrc) return [];

  return scriptSrc
    .replace(/^script-src\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
}

export interface VerifyBuildAgeGateOptions {
  distDir: string;
  appName?: string;
  isProduction?: boolean;
  requireGatedHtml?: boolean;
}

export interface VerifyBuildAgeGateResult {
  ok: boolean;
  errors: string[];
  htmlFilesScanned: number;
  inlineScriptsChecked: number;
  missingHashes: string[];
}

/**
 * Verifies built `dist/` output against Q5 Acceptance Tests #4, #13, and #14:
 * - Test #14: Every inline `<script>` in `dist/**\/*.html` has its exact `sha256-...` hash in `dist/_headers`.
 * - Test #13: Production bundles contain zero `"Reset age gate"` or preview OTP helper tokens.
 * - Test #4: Gated prerendered HTML contains page `<h1>`, `#age-gate` with `data-nosnippet`, `#app` with `inert`,
 *   zero `name=` on DOB inputs, and zero `bday-` autocomplete tokens.
 */
export function verifyBuildAgeGate(options: VerifyBuildAgeGateOptions): VerifyBuildAgeGateResult {
  const label = options.appName ?? options.distDir;
  const errors: string[] = [];
  const missingHashes: string[] = [];

  if (!fs.existsSync(options.distDir)) {
    return {
      ok: false,
      errors: [`${label}: dist directory does not exist (${options.distDir})`],
      htmlFilesScanned: 0,
      inlineScriptsChecked: 0,
      missingHashes,
    };
  }

  const headersPath = path.join(options.distDir, "_headers");
  if (!fs.existsSync(headersPath)) {
    errors.push(`${label}: missing dist/_headers`);
  }
  const headersContent = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, "utf8") : "";
  const allowedScriptTokens = new Set(extractCspScriptSrcTokens(headersContent));

  const htmlFiles = walkFiles(options.distDir, (filePath) => filePath.endsWith(".html"));
  if (htmlFiles.length === 0) {
    errors.push(`${label}: no HTML files found in ${options.distDir}`);
  }

  let inlineScriptsChecked = 0;

  for (const htmlFile of htmlFiles) {
    const relPath = path.relative(options.distDir, htmlFile);
    const html = fs.readFileSync(htmlFile, "utf8");
    const scripts = extractInlineScripts(html);
    inlineScriptsChecked += scripts.length;

    for (const scriptBody of scripts) {
      const hash = computeScriptSha256(scriptBody);
      if (!allowedScriptTokens.has(hash)) {
        missingHashes.push(hash);
        errors.push(
          `${label}: inline <script> in ${relPath} is missing CSP hash ${hash} in dist/_headers`,
        );
      }
    }

    if (options.requireGatedHtml) {
      if (!/<h1\b[^>]*>[\s\S]+?<\/h1>/i.test(html)) {
        errors.push(`${label}: gated HTML ${relPath} missing prerendered <h1> page content`);
      }
      if (!/<div\b[^>]*\bid=["']age-gate["'][^>]*\bdata-nosnippet\b/i.test(html)) {
        errors.push(`${label}: gated HTML ${relPath} missing #age-gate with data-nosnippet`);
      }
      if (!/<div\b[^>]*\bid=["']app["'][^>]*\binert\b/i.test(html)) {
        errors.push(`${label}: gated HTML ${relPath} missing #app with inert attribute`);
      }
      if (/<input\b[^>]*\bid=["']ag-(month|day|year)["'][^>]*\bname=/i.test(html)) {
        errors.push(`${label}: gated HTML ${relPath} must not set name= on DOB inputs`);
      }
      if (/autocomplete=["'][^"']*bday/i.test(html)) {
        errors.push(`${label}: gated HTML ${relPath} must not use bday-* autocomplete tokens`);
      }

      const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
      if (headMatch) {
        const headScripts = extractInlineScripts(headMatch[1] ?? "");
        if (headScripts.some((script) => script.includes("agAttached"))) {
          errors.push(
            `${label}: gated HTML ${relPath} placed body inline bootstrap <script> inside <head>`,
          );
        }
      }

      const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
      if (!bodyMatch) {
        errors.push(`${label}: gated HTML ${relPath} missing <body> element`);
      } else {
        const bodyContent = bodyMatch[1] ?? "";
        const gateMatch = bodyContent.match(/<div\b[^>]*\bid=["']age-gate["'][^>]*>/i);
        const appMatch = bodyContent.match(/<div\b[^>]*\bid=["']app["'][^>]*>/i);
        const bodyScripts = extractInlineScriptsWithPositions(bodyContent);
        const bootstrapScript = bodyScripts.find((script) => script.body.includes("agAttached"));

        if (!bootstrapScript) {
          errors.push(
            `${label}: gated HTML ${relPath} missing body inline bootstrap <script> inside <body>`,
          );
        } else if (
          !gateMatch ||
          gateMatch.index === undefined ||
          !appMatch ||
          appMatch.index === undefined ||
          bootstrapScript.index <= gateMatch.index ||
          bootstrapScript.index <= appMatch.index
        ) {
          errors.push(
            `${label}: gated HTML ${relPath} body inline bootstrap <script> must appear inside <body> after both #age-gate and #app`,
          );
        }
      }
    }
  }

  if (options.isProduction) {
    const bundleFiles = walkFiles(options.distDir, (filePath) =>
      /\.(html|js|mjs|cjs|css)$/i.test(filePath),
    );
    for (const bundleFile of bundleFiles) {
      const relPath = path.relative(options.distDir, bundleFile);
      const content = fs.readFileSync(bundleFile, "utf8");
      for (const forbidden of PRODUCTION_FORBIDDEN_TOKENS) {
        if (content.includes(forbidden)) {
          errors.push(
            `${label}: production bundle ${relPath} contains forbidden preview token "${forbidden}"`,
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    htmlFilesScanned: htmlFiles.length,
    inlineScriptsChecked,
    missingHashes,
  };
}
