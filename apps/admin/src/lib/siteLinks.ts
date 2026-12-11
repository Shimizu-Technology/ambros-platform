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

/** Current Guam's media folder, under its media origin (apps/current/src/lib/config.ts). */
const CURRENT_MEDIA_PREFIX = "poc-v1/current-guam";
/** Current Guam's own default when VITE_MEDIA_BASE_URL is unset (the preview bucket). */
const CURRENT_MEDIA_DEFAULT = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com";
const CURRENT_MEDIA_PREVIEW_PATTERN = /ambros-media-preview/i;

/**
 * An older Rewards photo saved as a path only, at the address Current Guam shows it from
 * (`mediaUrl` in apps/current): VITE_CURRENT_MEDIA_BASE_URL, set to Current's VITE_MEDIA_BASE_URL.
 * Unset, it falls back to the preview bucket as Current does, except on the live site
 * (`platformMode` "production"), where an unset, non-https or preview-bucket address shows no
 * photo rather than a preview one. A PLATFORM_MODE=production admin build refuses to build
 * without a production address (vite.config.ts).
 */
export function currentMediaUrl(
  path: string,
  platformMode?: string | null,
  env: EnvLike = import.meta.env as EnvLike,
): string | null {
  const clean = path.trim().replace(/^\/+/, "");
  if (!clean) return null;
  const configured = normalizeSiteUrl(env.VITE_CURRENT_MEDIA_BASE_URL);
  if (
    platformMode === "production" &&
    (!configured ||
      !configured.startsWith("https://") ||
      CURRENT_MEDIA_PREVIEW_PATTERN.test(new URL(configured).hostname))
  )
    return null;
  const base = configured ?? CURRENT_MEDIA_DEFAULT;
  return `${base}/${CURRENT_MEDIA_PREFIX}/${clean}`;
}

/** The full public address of a page, or null when that site's address isn't configured. */
export function siteHref(page: SitePage | null, bases: SiteBaseUrls = readSiteBaseUrls()) {
  if (!page) return null;
  const base = bases[page.site];
  return base ? `${base}${page.path}` : null;
}

/**
 * After a homepage save. The Ambros homepage is prerendered: a save queues a Netlify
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
 * One record's own public page, or null when the public site wouldn't show it, so staff never
 * land on a "not found" page. Whether it's shown comes from the API (`publicly_visible`,
 * `public_on`), computed with the same scopes the public controllers use (PublicVisibility):
 * hidden, draft, closed or past-deadline, ended, not started, a hidden brand category or island,
 * and sample records in production. A record without the flag gets no link.
 */
export const recordPages = {
  brand: (b: { slug: string; publicly_visible?: boolean }): SitePage | null =>
    b.publicly_visible && b.slug ? { site: "ambros", path: `/brands/${seg(b.slug)}` } : null,

  /** Ambros's own event page when Ambros shows it; otherwise Current's Events list. */
  event: (e: {
    slug: string;
    public_on?: { ambros: boolean; current: boolean };
  }): SitePage | null => {
    if (!e.slug || !e.public_on) return null;
    if (e.public_on.ambros) return { site: "ambros", path: `/events/${seg(e.slug)}` };
    if (e.public_on.current) return { site: "current", path: "/events" };
    return null;
  },

  communityProgram: (c: { active: boolean }): SitePage | null =>
    c.active ? { site: "ambros", path: "/community" } : null,

  job: (j: { slug: string; publicly_visible?: boolean }): SitePage | null =>
    j.publicly_visible && j.slug ? { site: "ambros", path: `/careers/${seg(j.slug)}/apply` } : null,

  island: (b: { slug: string; active: boolean }): SitePage | null =>
    b.active && b.slug ? { site: "ambros", path: `/oceania/${seg(b.slug)}` } : null,

  /** A shown notice: on its island's page, or on every page (the homepage) when it's for all. */
  announcement: (a: {
    branch_slug: string | null;
    publicly_visible?: boolean;
  }): SitePage | null => {
    if (!a.publicly_visible) return null;
    return a.branch_slug
      ? { site: "ambros", path: `/oceania/${seg(a.branch_slug)}` }
      : { site: "ambros", path: "/" };
  },

  /**
   * A shown Rewards item, on its Shop all category (items open in a sheet there; there's no page
   * per item). "New this week" items are on the New row too, but always on their own category.
   */
  rewardItem: (i: {
    category: string;
    publicly_visible?: boolean;
    category_active?: boolean;
  }): SitePage | null =>
    i.publicly_visible && i.category
      ? {
          site: "current",
          // A hidden category has no row: the item is on "All".
          path: `/rewards/shop/${i.category_active === false ? "all" : seg(i.category)}`,
        }
      : null,

  /** Only a running promotion opens at /promos/:slug (Current's PromoLanding). */
  promotion: (p: { slug: string; publicly_visible?: boolean }): SitePage | null =>
    p.publicly_visible && p.slug ? { site: "current", path: `/promos/${seg(p.slug)}` } : null,
};
