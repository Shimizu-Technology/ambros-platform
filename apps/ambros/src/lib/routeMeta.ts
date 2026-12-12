/**
 * Search and sharing copy for each public route, used in two places: the build writes one HTML
 * shell per route with these tags already in <head> (social unfurlers such as WhatsApp and
 * iMessage don't run JavaScript), and <RouteMeta> keeps them right as visitors navigate.
 * Brand and event detail pages refine theirs from the API (applyDocumentOgMeta), and the
 * og-meta edge function rewrites them for unfurlers.
 */

import { SITE_TITLE, formatPageTitle } from "./pageTitle";

/** Production preview host; local and test builds without SITE_URL fall back to it. */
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
}

export const ROUTE_META: readonly RouteMetaEntry[] = [
  { pattern: "/", shell: "index", title: SITE_TITLE, description: DEFAULT_DESCRIPTION },
  {
    pattern: "/about",
    shell: "about",
    title: formatPageTitle("Our story"),
    description:
      "How a Guam family business founded in 1949 grew to serve Guam, Saipan, Palau and American Samoa.",
  },
  {
    pattern: "/brands",
    shell: "brands",
    title: formatPageTitle("Brands"),
    description: "The brands Ambros Inc. distributes in Guam, Saipan, Palau and American Samoa.",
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

/** SITE_URL without a trailing slash; anything that isn't an http(s) origin gives the default. */
export function normalizeSiteUrl(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^/\s]+$/i.test(trimmed) ? trimmed : DEFAULT_SITE_URL;
}

/** Absolute canonical URL for a served route, or null for an unknown path. */
export function canonicalUrlFor(siteUrl: string, pathname: string): string | null {
  if (!resolveRouteMeta(pathname)) return null;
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
  if (canonicalPath) {
    const url = escapeAttribute(`${normalizeSiteUrl(siteUrl)}${canonicalPath}`);
    output = output.replace(
      "</head>",
      `  <link rel="canonical" href="${url}" />\n    <meta property="og:url" content="${url}" />\n  </head>`,
    );
  }
  return output;
}
