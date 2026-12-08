import fs from "node:fs";
import path from "node:path";
import {
  AGE_GATE_STYLES,
  getBodyInlineScript,
  getHeadInlineScript,
  renderAgeGateMarkup,
} from "../packages/age-gate/dist/index.js";
import {
  buildCspHeaderValue,
  computeHtmlScriptHashes,
  upsertHeadersCsp,
} from "../packages/age-gate/dist/csp.js";

export function resolveIsPreviewMode(env = process.env) {
  const mode = String(env.PLATFORM_MODE || env.VITE_PLATFORM_MODE || "")
    .trim()
    .toLowerCase();
  if (mode === "production") return false;
  if (mode === "preview") return true;
  return false;
}

function collectHtmlFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectHtmlFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * Vite plugin for co-signed Q5 age-gate prerender injection and build-time CSP script hashing.
 * Register AFTER `createIndexabilityPlugin` so `dist/_headers` already exists when `closeBundle` runs.
 */
export function createAgeGatePlugin({ config, gateIndexHtml = true, env = process.env }) {
  const isPreview = resolveIsPreviewMode(env);
  const effectiveConfig = { ...config, isPreview };
  const appRootId = effectiveConfig.appRootId ?? "app";
  let outDir = "dist";

  return {
    name: "ambros-age-gate-prerender-csp",
    config() {
      return {
        define: {
          __AGE_GATE_PREVIEW__: JSON.stringify(isPreview),
        },
      };
    },
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    transformIndexHtml(html) {
      const headScript = getHeadInlineScript({
        cookieName: effectiveConfig.cookieName,
        copyVersion: effectiveConfig.copyVersion,
        appRootId,
      });

      const headInjection = [
        `<style data-age-gate>${AGE_GATE_STYLES}</style>`,
        `<script>${headScript}</script>`,
      ].join("\n    ");

      let output = html.replace("</head>", `    ${headInjection}\n  </head>`);

      if (gateIndexHtml) {
        const gateMarkup = renderAgeGateMarkup(effectiveConfig);
        output = output.replace(/<body([^>]*)>/i, `<body$1>\n    ${gateMarkup}`);

        const appDivPattern = new RegExp(
          `<div\\s+id=["']${appRootId}["'](?![^>]*\\binert\\b)`,
          "i",
        );
        output = output.replace(appDivPattern, `<div id="${appRootId}" inert`);

        const bodyScript = getBodyInlineScript(effectiveConfig);
        const bodyScriptTag = `<script>${bodyScript}</script>`;
        if (/<script\b[^>]*type=["']module["']/i.test(output)) {
          output = output.replace(
            /<script\b([^>]*type=["']module["'])/i,
            `${bodyScriptTag}\n    <script$1`,
          );
        } else {
          output = output.replace("</body>", `    ${bodyScriptTag}\n  </body>`);
        }
      }

      return output;
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;

      const htmlFiles = collectHtmlFiles(outDir);
      const hashes = new Set();

      for (const htmlFile of htmlFiles) {
        const html = fs.readFileSync(htmlFile, "utf8");
        for (const hash of computeHtmlScriptHashes(html)) {
          hashes.add(hash);
        }
      }

      const headersPath = path.join(outDir, "_headers");
      const existingHeaders = fs.existsSync(headersPath)
        ? fs.readFileSync(headersPath, "utf8")
        : "/*\n  X-Content-Type-Options: nosniff\n";

      const cspValue = buildCspHeaderValue(Array.from(hashes));
      const nextHeaders = upsertHeadersCsp(existingHeaders, cspValue);
      fs.writeFileSync(headersPath, nextHeaders, "utf8");
    },
  };
}
