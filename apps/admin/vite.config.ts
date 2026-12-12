import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createCspPlugin, sentryIngestOrigin } from "../../scripts/vite-csp-plugin.mjs";
import { assertCurrentMediaBase } from "./buildGuard";
import { adminCspSources } from "./csp";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * `vite preview` serves the security headers the build wrote to dist/_headers, the same ones
 * Netlify serves, so the CSP e2e check (e2e/admin-csp.spec.ts) runs the built admin under them.
 */
function previewHeadersFromBuild(): Plugin {
  let outDir = path.join(APP_ROOT, "dist");
  return {
    name: "admin-preview-built-headers",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        try {
          const headers = fs.readFileSync(path.join(outDir, "_headers"), "utf8");
          for (const name of ["Content-Security-Policy", "X-Frame-Options"]) {
            const value = headers.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, "im"))?.[1];
            if (value) res.setHeader(name, value.trim());
          }
        } catch {
          // No build yet: serve without them.
        }
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, APP_ROOT, ""), ...process.env };
  const platformMode = assertCurrentMediaBase(env, mode);
  const csp =
    mode === "test"
      ? null
      : adminCspSources(env, {
          platformMode,
          sentryOrigin: sentryIngestOrigin(env.VITE_SENTRY_DSN),
        });
  return {
    define: {
      __PLATFORM_MODE__: JSON.stringify(platformMode),
      // Trimmed here so a blank DSN folds away and the Sentry chunk isn't emitted (src/errorTracking.ts).
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify((env.VITE_SENTRY_DSN ?? "").trim()),
    },
    plugins: [
      react(),
      tailwindcss(),
      createIndexabilityPlugin({ appName: "apps/admin", forceNoIndex: true }),
      // D-28. After the indexability plugin, whose closeBundle writes dist/_headers first.
      ...(csp ? [createCspPlugin(csp)] : []),
      previewHeadersFromBuild(),
    ],
    server: {
      port: 5174,
    },
  };
});
