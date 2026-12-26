import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { createServer, type Plugin, type Rollup } from "vite";
import { renderAppShellMain } from "../src/lib/heroPrerender";
import {
  PRERENDERED_ROUTES,
  ROUTE_META,
  renderRouteShell,
  type RouteMetaEntry,
} from "../src/lib/routeMeta";

const APP_MARKER = "<!--AMBROS_APP-->";
const SITE_URL_TOKEN = /%AMBROS_SITE_URL%/g;

/** The page chunks each shell that isn't prerendered opens with, next to the app chunk. */
const SHELL_PAGES: Record<string, string[]> = {
  tobacco: ["TobaccoDivisionPage"],
  brand: ["BrandDetailPage", "BrandsDirectoryPage"],
  oceania: ["OceaniaDirectoryPage"],
  hub: ["BranchHubPage"],
  job: ["JobApplyPage"],
  community: ["CommunityPage"],
  events: ["EventsPage"],
  event: ["EventDetailPage"],
  contact: ["ContactPage"],
  privacy: ["PrivacyPage"],
  terms: ["TermsPage"],
};

export interface PrerenderPluginOptions {
  siteUrl: string;
  platformMode: string;
  mediaBaseUrl: string | undefined;
  apiBaseUrl: string | undefined;
  define: Record<string, string>;
  /** The public site-settings payload, or null when the build can't get one. */
  loadSiteSettings: () => Promise<unknown>;
}

/** The chunks these source modules need that the entry script doesn't already load. */
function chunksFor(modules: string[], bundle: Rollup.OutputBundle): string[] {
  const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const collect = (fileName: string, into: Set<string>) => {
    if (into.has(fileName)) return into;
    into.add(fileName);
    byFile.get(fileName)?.imports.forEach((imported) => collect(imported, into));
    return into;
  };
  const initial = new Set<string>();
  chunks.filter((chunk) => chunk.isEntry).forEach((chunk) => collect(chunk.fileName, initial));
  const needed = new Set<string>();
  for (const name of modules) {
    const chunk = chunks.find((c) => c.moduleIds.some((id) => id.endsWith(`/src/${name}.tsx`)));
    if (!chunk) throw new Error(`prerender: no built chunk for src/${name}.tsx`);
    collect(chunk.fileName, needed);
  }
  return [...needed].filter((fileName) => !initial.has(fileName));
}

/**
 * Writes the HTML Netlify serves: index.html, one shell per route (dist/shells/, each with its
 * own title, description and sharing tags) and app-shell.html for everything else. Routes marked
 * `prerender` in ROUTE_META carry the page itself, rendered by src/prerender.tsx; the others
 * carry a neutral line until the app draws them, so they never paint another page's content.
 */
export function prerenderPlugin(options: PrerenderPluginOptions): Plugin {
  let outDir = "dist";
  let root = process.cwd();
  let mode = "production";

  async function renderPages(entries: readonly RouteMetaEntry[]) {
    const payload = await options.loadSiteSettings();
    // The page modules run through Vite, so the prerender and the browser build share one source
    // and the same build-time values.
    const server = await createServer({
      configFile: false,
      root,
      mode,
      define: options.define,
      plugins: [react()],
      appType: "custom",
      logLevel: "error",
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      // React Router ships both module formats; take the ES modules the browser build uses.
      ssr: {
        noExternal: ["react-router-dom", "react-router"],
        resolve: { conditions: ["module-sync", "module", "import", "default"] },
      },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    try {
      const { renderPage } = (await server.ssrLoadModule(
        "/src/prerender.tsx",
      )) as typeof import("../src/prerender");
      const pages = new Map<string, { html: string; data: string }>();
      for (const { pattern } of entries) {
        pages.set(pattern, await renderPage(pattern, payload, options));
      }
      return pages;
    } finally {
      await server.close();
    }
  }

  return {
    name: "ambros-prerender",
    configResolved(resolved) {
      root = resolved.root;
      mode = resolved.mode;
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    transformIndexHtml(html) {
      const page = html.replace(SITE_URL_TOKEN, options.siteUrl);
      const api = options.apiBaseUrl?.trim();
      if (!api?.startsWith("https://")) return page;
      // Every page asks the API as soon as it runs, so the connection can open meanwhile.
      const link = `<link rel="preconnect" href="${new URL(api).origin}" crossorigin />`;
      return page.replace("</head>", () => `  ${link}\n  </head>`);
    },
    async writeBundle(_output, bundle) {
      const indexPath = path.join(outDir, "index.html");
      if (!fs.existsSync(indexPath)) return;
      const template = fs.readFileSync(indexPath, "utf8");
      if (!template.includes(APP_MARKER)) throw new Error(`index.html lost its ${APP_MARKER}`);
      const pages = await renderPages(PRERENDERED_ROUTES);
      const neutral = template.replace(APP_MARKER, renderAppShellMain());

      fs.mkdirSync(path.join(outDir, "shells"), { recursive: true });
      for (const entry of ROUTE_META) {
        const page = pages.get(entry.pattern);
        // The page is already readable, so the app gives way to the fonts and the hero photo.
        const priority = page ? ' fetchpriority="low"' : "";
        // Its page chunk waits too: fetched up front, the homepage's nine files slow the photo.
        const pageChunks = page ? [] : (SHELL_PAGES[entry.shell] ?? []);
        const chunks = chunksFor(["start", ...pageChunks.map((name) => `pages/${name}`)], bundle);
        // Fetch route styles alongside their chunks on direct visits. Vite loads them on navigation.
        const styles = new Set(
          chunks.flatMap((file) => [...(bundle[file]?.viteMetadata?.importedCss ?? [])]),
        );
        // Both brand and division pages need island contacts. Start that request with
        // the shell so rendering the page doesn't open another API round trip.
        const api = options.apiBaseUrl?.trim().replace(/\/+$/, "");
        const contacts =
          entry.shell === "brand" && api?.startsWith("https://")
            ? `  <link rel="preload" as="fetch" crossorigin href="${new URL(`${api}/api/v1/public/branches`).href}" />\n  `
            : "";
        const preloads =
          contacts +
          [...styles]
            .map((file) => `  <link rel="stylesheet" crossorigin href="/${file}" />\n  `)
            .join("") +
          chunks
            .map(
              (file) => `  <link rel="modulepreload" crossorigin href="/${file}"${priority} />\n  `,
            )
            .join("");
        // Replacer functions: page copy may hold "$&", which a replacement string would expand.
        let html = page
          ? template
              .replace(APP_MARKER, () => page.html)
              .replace(
                '<script type="module"',
                () => `${page.data}\n    <script type="module" blocking="render"`,
              )
          : neutral;
        html = html.replace("</head>", () => `${preloads}</head>`);
        const canonicalPath = entry.pattern.includes(":") ? null : entry.pattern;
        html = renderRouteShell(html, entry, options.siteUrl, canonicalPath);
        const file = entry.pattern === "/" ? "index.html" : `shells/${entry.shell}.html`;
        fs.writeFileSync(path.join(outDir, file), html, "utf8");
      }
      // Unknown paths (404) name no canonical page.
      fs.writeFileSync(path.join(outDir, "app-shell.html"), neutral, "utf8");
    },
  };
}
