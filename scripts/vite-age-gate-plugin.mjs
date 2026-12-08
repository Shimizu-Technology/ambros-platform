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

function escapeHtmlText(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value) {
  return escapeHtmlText(value).replace(/"/g, "&quot;");
}

function applyGatedShellToHtml(baseHtml, routeConfig, routeMeta = {}) {
  const appRootId = routeConfig.appRootId ?? "app";
  let output = baseHtml;

  if (routeMeta.title) {
    output = output.replace(
      /<title>[\s\S]*?<\/title>/i,
      `<title>${escapeHtmlText(routeMeta.title)}</title>`,
    );
  }

  if (routeMeta.ogDescription) {
    const safeTitle = escapeHtmlAttr(routeMeta.ogTitle || routeMeta.title || routeConfig.brandName);
    const safeDesc = escapeHtmlAttr(routeMeta.ogDescription);
    const ogTags = [
      `<meta name="description" content="${safeDesc}" />`,
      `<meta property="og:title" content="${safeTitle}" />`,
      `<meta property="og:description" content="${safeDesc}" />`,
    ];
    if (routeMeta.ogImage) {
      ogTags.push(`<meta property="og:image" content="${escapeHtmlAttr(routeMeta.ogImage)}" />`);
    }
    output = output.replace(/<\/head>/i, `    ${ogTags.join("\n    ")}\n  </head>`);
  }

  if (routeMeta.heading && routeMeta.body) {
    output = output.replace(
      /<main>[\s\S]*?<\/main>/i,
      `<main>\n        <h1>${escapeHtmlText(routeMeta.heading)}</h1>\n        <p>${escapeHtmlText(routeMeta.body)}</p>\n      </main>`,
    );
  }

  const gateMarkup = renderAgeGateMarkup(routeConfig);
  output = output.replace(/<body([^>]*)>/i, `<body$1>\n    ${gateMarkup}`);

  const appDivPattern = new RegExp(`<div\\s+id=["']${appRootId}["'](?![^>]*\\binert\\b)`, "i");
  output = output.replace(appDivPattern, `<div id="${appRootId}" inert`);

  const bodyScript = getBodyInlineScript(routeConfig);
  const bodyScriptTag = `<script>${bodyScript}</script>`;
  output = output.replace(/<\/body>/i, `    ${bodyScriptTag}\n  </body>`);

  return output;
}

/**
 * Vite plugin for co-signed Q5 age-gate prerender injection and build-time CSP script hashing.
 * Register AFTER `createIndexabilityPlugin` so `dist/_headers` already exists when `closeBundle` runs.
 */
export function createAgeGatePlugin({
  config,
  gateIndexHtml = true,
  gatedRoutes = [],
  env = process.env,
  cspExtraSources = {},
}) {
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
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        const rawUrl = req.url || "/";
        const [pathname, query = ""] = rawUrl.split("?");
        if (pathname && pathname !== "/" && !path.extname(pathname)) {
          const clean = pathname.replace(/^\/+|\/+$/g, "");
          if (clean && !clean.includes("..")) {
            const candidate = path.join(outDir, clean, "index.html");
            if (fs.existsSync(candidate)) {
              req.url = `/${clean}/index.html${query ? `?${query}` : ""}`;
            }
          }
        }
        next();
      });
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

      let output = html.replace(/<\/head>/i, `    ${headInjection}\n  </head>`);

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
        output = output.replace(/<\/body>/i, `    ${bodyScriptTag}\n  </body>`);
      }

      return output;
    },
    closeBundle() {
      if (!fs.existsSync(outDir)) return;

      const builtIndexPath = path.join(outDir, "index.html");
      if (gatedRoutes.length > 0 && fs.existsSync(builtIndexPath)) {
        const baseIndexHtml = fs.readFileSync(builtIndexPath, "utf8");
        for (const route of gatedRoutes) {
          const relRoute = String(route.path || "").replace(/^\/+|\/+$/g, "");
          if (!relRoute) continue;

          const routeConfig = {
            ...effectiveConfig,
            ...(route.subtitle ? { subtitle: route.subtitle } : {}),
            ...(route.lockoutLinks ? { lockoutLinks: route.lockoutLinks } : {}),
          };
          const routeHtml = applyGatedShellToHtml(baseIndexHtml, routeConfig, route);
          const routeDir = path.join(outDir, relRoute);
          fs.mkdirSync(routeDir, { recursive: true });
          fs.writeFileSync(path.join(routeDir, "index.html"), routeHtml, "utf8");
        }
      }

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

      const cspValue = buildCspHeaderValue(Array.from(hashes), {}, cspExtraSources);
      const nextHeaders = upsertHeadersCsp(existingHeaders, cspValue);
      fs.writeFileSync(headersPath, nextHeaders, "utf8");
    },
  };
}
