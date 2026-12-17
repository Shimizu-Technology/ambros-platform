/**
 * Search and sharing copy for each public route, used in two places: the build writes one HTML
 * shell per route with these tags already in <head> (social unfurlers such as WhatsApp and
 * iMessage don't run JavaScript), and <RouteMeta> keeps them right as visitors navigate.
 * Brand and event detail pages refine theirs from the API (applyDocumentOgMeta), and the
 * og-meta edge function rewrites them for unfurlers.
 */

import { SITE_TITLE, formatPageTitle } from "./pageTitle";

/**
 * Preview host. The build always passes a SITE_URL already validated by the indexability guard
 * (scripts/vite-indexability-plugin.mjs), so this is only reached by tests and the dev server.
 */
export const DEFAULT_SITE_URL = "https://ambros.shimizu-technology.com";

export const DEFAULT_DESCRIPTION =
  "Ambros Inc., family-owned since 1949, distributes beverage, snack and household brands across Guam, Saipan, Palau and American Samoa.";

/** Shared card image: the Ambros crest on paper, no product or alcohol imagery. */
export const OG_IMAGE_PATH = "/og-card.png";

export interface RouteMetaEntry {
  /** Path pattern, as in App.tsx (`:slug` matches one segment). */
  pattern: string;
  /** Built shell under dist/shells/ that netlify.toml serves for this pattern. */
  shell: string;
  title: string;
  description: string;
  /** Stays out of search even in production: noindex, no canonical, not in the sitemap. */
  noindex?: boolean;
  /**
   * The build renders this page into its HTML and the app hydrates it. "no-query" pages read
   * filters from the query string, so a link that carries one is drawn by the app instead.
   */
  prerender?: "any-query" | "no-query";
}

export const ROUTE_META: readonly RouteMetaEntry[] = [
  {
    pattern: "/",
    shell: "index",
    title: SITE_TITLE,
    description: DEFAULT_DESCRIPTION,
    prerender: "any-query",
  },
  {
    pattern: "/about",
    shell: "about",
    title: formatPageTitle("Our story"),
    description:
      "How a Guam family business founded in 1949 grew to serve Guam, Saipan, Palau and American Samoa.",
    prerender: "any-query",
  },
  {
    pattern: "/brands",
    shell: "brands",
    title: formatPageTitle("Brands"),
    description: "The brands Ambros Inc. distributes in Guam, Saipan, Palau and American Samoa.",
    prerender: "no-query",
  },
  {
    // Tobacco stays out of search (AGENTS.md rule 3). Listed before /brands/:slug so it wins.
    pattern: "/brands/tobacco",
    shell: "tobacco",
    title: formatPageTitle("Tobacco Division"),
    description:
      "Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). 21+ only.",
    noindex: true,
  },
  {
    pattern: "/brands/:slug",
    shell: "brand",
    title: formatPageTitle("Our brands"),
    description: "The brands Ambros Inc. distributes in Guam, Saipan, Palau and American Samoa.",
  },
  {
    pattern: "/oceania",
    shell: "oceania",
    title: formatPageTitle("Island companies"),
    description:
      "The Ambros island companies in Guam, Saipan, Palau and American Samoa, with hours and contacts for each.",
  },
  {
    pattern: "/oceania/:slug",
    shell: "hub",
    title: formatPageTitle("Island company"),
    description: "Hours, contacts, brands and open jobs for this Ambros island company.",
  },
  {
    pattern: "/careers",
    shell: "careers",
    title: formatPageTitle("Careers"),
    description: "Open jobs at Ambros Inc. and its island companies, and how to apply.",
    prerender: "no-query",
  },
  {
    pattern: "/careers/:slug/apply",
    shell: "job",
    title: formatPageTitle("Apply"),
    description: "Apply for a job at Ambros Inc.",
  },
  {
    pattern: "/community",
    shell: "community",
    title: formatPageTitle("Community"),
    description:
      "The community programs Ambros Inc. runs and the causes it supports across Guam and the islands.",
  },
  {
    pattern: "/events",
    shell: "events",
    title: formatPageTitle("Events"),
    description: "Community and signature events from Ambros Inc. across Guam and the islands.",
  },
  {
    pattern: "/events/:slug",
    shell: "event",
    title: formatPageTitle("Events"),
    description: "Community and signature events from Ambros Inc. across Guam and the islands.",
  },
  {
    pattern: "/contact",
    shell: "contact",
    title: formatPageTitle("Contact"),
    description: "Phone numbers, emails and hours for each Ambros Inc. team and island company.",
  },
  {
    pattern: "/privacy",
    shell: "privacy",
    title: formatPageTitle("Privacy policy"),
    description: "How Ambros Inc. collects, uses and protects your information.",
  },
  {
    pattern: "/terms",
    shell: "terms",
    title: formatPageTitle("Terms of Use"),
    description: "The terms for using the Ambros Inc. website.",
  },
];

export const PRERENDERED_ROUTES = ROUTE_META.filter((entry) => entry.prerender);

/** "/About/" → "/about"; the root stays "/". */
export function normalizePath(pathname: string): string {
  const trimmed = (pathname.split(/[?#]/)[0] ?? "").replace(/\/+$/, "").toLowerCase();
  return trimmed === "" ? "/" : trimmed;
}

function matchesPattern(pattern: string, pathname: string): boolean {
  const want = pattern.split("/");
  const have = pathname.split("/");
  if (want.length !== have.length) return false;
  return want.every((part, i) => (part.startsWith(":") ? Boolean(have[i]) : part === have[i]));
}

/** The route's entry, or null for a path the site doesn't serve. */
export function resolveRouteMeta(pathname: string): RouteMetaEntry | null {
  const normalized = normalizePath(pathname);
  return ROUTE_META.find((entry) => matchesPattern(entry.pattern, normalized)) ?? null;
}

/**
 * The guard's SITE_URL shape (parseSiteUrl in scripts/vite-indexability-plugin.mjs): a bare,
 * lower-case https origin. Anything else gives the preview default.
 */
export function normalizeSiteUrl(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(trimmed) ? trimmed : DEFAULT_SITE_URL;
}

/** Absolute canonical URL for a served, indexable route; null for unknown or noindex paths. */
export function canonicalUrlFor(siteUrl: string, pathname: string): string | null {
  const entry = resolveRouteMeta(pathname);
  if (!entry || entry.noindex) return null;
  const normalized = normalizePath(pathname);
  return `${normalizeSiteUrl(siteUrl)}${normalized === "/" ? "/" : normalized}`;
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Rewrites the built index.html's title, description, Open Graph and Twitter tags for one route.
 * `canonicalPath` adds the canonical link and og:url; dynamic routes (`:slug`) leave both out,
 * and <RouteMeta> adds them in the browser.
 */
export function renderRouteShell(
  html: string,
  entry: RouteMetaEntry,
  siteUrl: string,
  canonicalPath: string | null,
): string {
  const title = escapeAttribute(entry.title);
  const description = escapeAttribute(entry.description);
  const setContent = (source: string, attr: string, key: string, value: string) =>
    source.replace(
      new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`, "i"),
      `$1${value}$2`,
    );

  let output = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`);
  output = setContent(output, "name", "description", description);
  output = setContent(output, "property", "og:title", title);
  output = setContent(output, "property", "og:description", description);
  output = setContent(output, "name", "twitter:title", title);
  output = setContent(output, "name", "twitter:description", description);

  output = output
    .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
    .replace(/\s*<meta\s+property="og:url"[^>]*>/gi, "");
  if (entry.noindex) {
    // Noindex in every build, production included, whatever the indexability switch did.
    output = output.replace(/\s*<meta\s+name="robots"[^>]*>/gi, "");
    return output.replace(
      "</head>",
      `  <meta name="robots" content="noindex,nofollow" />\n  </head>`,
    );
  }
  if (canonicalPath) {
    const url = escapeAttribute(`${normalizeSiteUrl(siteUrl)}${canonicalPath}`);
    output = output.replace(
      "</head>",
      `  <link rel="canonical" href="${url}" />\n    <meta property="og:url" content="${url}" />\n  </head>`,
    );
  }
  return output;
}
