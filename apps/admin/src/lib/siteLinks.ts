import type { AdminSectionId } from "../types/admin";

/**
 * Where each admin screen's content shows on the public websites (slice F0).
 *
 * The site addresses come from VITE_AMBROS_SITE_URL and VITE_CURRENT_SITE_URL. When one isn't set
 * (or isn't an http(s) address), every link to that site is hidden rather than shown broken.
 *   local:   VITE_AMBROS_SITE_URL=http://localhost:5173  VITE_CURRENT_SITE_URL=http://localhost:5175
 *   preview: set in apps/admin/netlify.toml (ambros. and current.shimizu-technology.com)
 *
 * The paths match the public routers: apps/ambros/src/App.tsx and apps/current/src/App.tsx.
 */
export type PublicSite = "ambros" | "current";

export interface SitePage {
  site: PublicSite;
  /** Starts with "/"; may end in a #anchor. */
  path: string;
}

export type SiteBaseUrls = Record<PublicSite, string | null>;

type EnvLike = Record<string, unknown>;

/** A usable site address (http or https, no trailing slash), or null. */
export function normalizeSiteUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function readSiteBaseUrls(env: EnvLike = import.meta.env as EnvLike): SiteBaseUrls {
  return {
    ambros: normalizeSiteUrl(env.VITE_AMBROS_SITE_URL),
    current: normalizeSiteUrl(env.VITE_CURRENT_SITE_URL),
  };
}

/** The full public address of a page, or null when that site's address isn't configured. */
export function siteHref(page: SitePage | null, bases: SiteBaseUrls = readSiteBaseUrls()) {
  if (!page) return null;
  const base = bases[page.site];
  return base ? `${base}${page.path}` : null;
}

/**
 * After a homepage or legal-pages save. The Ambros site is prerendered: a save queues a Netlify
 * rebuild 60 seconds later (NetlifyRebuildHookService debounce), and the build itself takes about
 * a minute, so the page as first loaded catches up in about 2 minutes.
 */
export const WEBSITE_UPDATE_NOTE =
  "Your changes show on the website within about 2 minutes. If you don't see them yet, wait a moment and refresh the page.";

const seg = (slug: string) => encodeURIComponent(slug.trim());

/** The page each content screen edits, for the link in its header. */
export const SECTION_PAGES: Partial<Record<AdminSectionId, SitePage>> = {
  homepage: { site: "ambros", path: "/" },
  brands: { site: "ambros", path: "/brands" },
  history: { site: "ambros", path: "/about" },
  // The leadership row sits inside the homepage founder story.
  leadership: { site: "ambros", path: "/#leadership-heading" },
  events: { site: "ambros", path: "/events" },
  branches: { site: "ambros", path: "/oceania" },
  // Announcements show as the notice bar at the top of every page.
  announcements: { site: "ambros", path: "/" },
  contact_desks: { site: "ambros", path: "/contact" },
  careers: { site: "ambros", path: "/careers" },
  site_settings: { site: "ambros", path: "/terms" },
  this_week: { site: "current", path: "/events" },
  promotions: { site: "current", path: "/" },
  rewards_shop: { site: "current", path: "/rewards/shop" },
};

/**
 * One record's own public page. Each returns null when the public can't see the record (hidden,
 * draft, ended), so staff are never sent to a "not found" page.
 */
export const recordPages = {
  brand: (b: { slug: string; active: boolean }): SitePage | null =>
    b.active && b.slug ? { site: "ambros", path: `/brands/${seg(b.slug)}` } : null,

  /**
   * Upcoming events only (past ones leave the website). Ambros events have their own page;
   * Current-only events are listed on Current's Events tab.
   */
  event: (
    e: {
      slug: string;
      active: boolean;
      site_scope: string;
      starts_at: string;
      ends_at: string | null;
    },
    now: Date = new Date(),
  ): SitePage | null => {
    if (!e.active || !e.slug) return null;
    const last = Date.parse(e.ends_at ?? e.starts_at);
    if (Number.isFinite(last) && last < now.getTime()) return null;
    if (e.site_scope === "current") return { site: "current", path: "/events" };
    return { site: "ambros", path: `/events/${seg(e.slug)}` };
  },

  communityProgram: (c: { active: boolean }): SitePage | null =>
    c.active ? { site: "ambros", path: "/community" } : null,

  /** Only open jobs are on the website; drafts and closed jobs aren't. */
  job: (j: { slug: string; status: string }): SitePage | null =>
    j.status === "open" && j.slug
      ? { site: "ambros", path: `/careers/${seg(j.slug)}/apply` }
      : null,

  island: (b: { slug: string; active: boolean }): SitePage | null =>
    b.active && b.slug ? { site: "ambros", path: `/oceania/${seg(b.slug)}` } : null,

  /** A live notice: on its island's page, or on every page (the homepage) when it's for all. */
  announcement: (a: { status: string; branch_slug: string | null }): SitePage | null => {
    if (a.status !== "live") return null;
    return a.branch_slug
      ? { site: "ambros", path: `/oceania/${seg(a.branch_slug)}` }
      : { site: "ambros", path: "/" };
  },

  /** Current Guam shows running and upcoming promotions at /promos/:slug. */
  promotion: (p: { slug: string; status: string }): SitePage | null =>
    (p.status === "live" || p.status === "scheduled") && p.slug
      ? { site: "current", path: `/promos/${seg(p.slug)}` }
      : null,
};
