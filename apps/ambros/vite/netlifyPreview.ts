import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * `vite preview` answers every unknown path with index.html, which here is the prerendered
 * homepage. Netlify serves each route its own shell (the 200 and 404 rewrites in netlify.toml), so
 * without this plugin the e2e suite and the Lighthouse gate would load a page no visitor gets:
 * the homepage, hero photo included, under /about. It applies those rewrites to the preview
 * server: the first matching rule wins, and a real file in dist beats a rule. Redirects (301,
 * 302) and the 410 rules are left out; no hermetic run needs them.
 *
 * It also sends the Content-Security-Policy the build wrote to dist/_headers, the one Netlify
 * serves, so a page that breaks the CSP fails the e2e suite ("Ambros CSP" in
 * e2e/ambros-final-polish.spec.ts).
 */

export interface RedirectRule {
  from: string;
  to: string;
  status: number;
}

/** Every [[redirects]] rule of a netlify.toml, in order. */
export function parseRedirects(toml: string): RedirectRule[] {
  return toml
    .split("[[redirects]]")
    .slice(1)
    .map((block) => ({
      from: block.match(/from = "([^"]+)"/)?.[1] ?? "",
      to: block.match(/to = "([^"]+)"/)?.[1] ?? "",
      status: Number(block.match(/status = (\d+)/)?.[1] ?? 0),
    }));
}

/** Netlify matching: the trailing slash is ignored, `:name` is one segment, `/*` is the rest. */
export function ruleMatches(from: string, pathname: string): boolean {
  const pattern = from
    .replace(/\/\*$/, "(?:/.*)?")
    .replace(/:[a-z]+/gi, "[^/]+")
    .replace(/\.(?!\*)/g, "\\.");
  return new RegExp(`^${pattern}/?$`, "i").test(pathname);
}

export function netlifyPreviewPlugin(tomlPath: string): Plugin {
  return {
    name: "ambros-netlify-preview",
    configurePreviewServer(server) {
      const outDir = path.resolve(server.config.root, server.config.build.outDir);
      const rules = parseRedirects(fs.readFileSync(tomlPath, "utf8")).filter(
        (rule) => rule.status === 200 || rule.status === 404,
      );
      // Read once: `vite preview` serves a finished build, so its _headers doesn't change.
      let csp: string | undefined;
      try {
        const headers = fs.readFileSync(path.join(outDir, "_headers"), "utf8");
        csp = headers.match(/^\s*Content-Security-Policy\s*:\s*(.+)$/im)?.[1]?.trim();
      } catch {
        // No build yet: serve without a CSP.
      }
      server.middlewares.use((req, res, next) => {
        if (csp) res.setHeader("Content-Security-Policy", csp);
        const [pathname = "/", query] = (req.url ?? "/").split("?");
        const isPage = req.method === "GET" || req.method === "HEAD";
        const file = path.join(outDir, pathname);
        const isFile =
          file.startsWith(outDir + path.sep) &&
          fs.statSync(file, { throwIfNoEntry: false })?.isFile();
        if (!isPage || pathname === "/" || isFile) {
          next();
          return;
        }
        const rule = rules.find((candidate) => ruleMatches(candidate.from, pathname));
        if (rule?.status === 404) {
          // Vite answers 200 for any file it serves, so the 404 page is sent from here.
          res.writeHead(404, { "Content-Type": "text/html" });
          res.end(req.method === "HEAD" ? "" : fs.readFileSync(path.join(outDir, rule.to)));
          return;
        }
        if (rule) req.url = `${rule.to}${query ? `?${query}` : ""}`;
        next();
      });
    },
  };
}
