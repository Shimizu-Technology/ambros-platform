import { ExternalLink } from "lucide-react";
import { buttonClasses } from "../ui";
import { siteHref, type SiteBaseUrls, type SitePage } from "../lib/siteLinks";

interface OpenOnSiteProps {
  /** The public page; null (a hidden or ended record) shows nothing. */
  page: SitePage | null;
  /** What's being opened, read out after the visible label: "See it on the website: Island Water". */
  name?: string;
  /** "header" is a button-style link under a screen's title; "row" is a plain link in a list row. */
  variant?: "header" | "row";
  /** Tests pass the site addresses; the app reads them from the build settings. */
  bases?: SiteBaseUrls;
}

/**
 * "See it on the website": opens the public page in a new tab. Shows nothing when the site's
 * address isn't configured or the record isn't public, so it never leads to a broken page.
 */
export function OpenOnSite({ page, name, variant = "row", bases }: OpenOnSiteProps) {
  const href = siteHref(page, bases);
  if (!href || !page) return null;
  const siteName = page.site === "current" ? "the Current Guam website" : "the Ambros website";
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="open-on-site"
      className={
        variant === "header"
          ? buttonClasses({ variant: "secondary" })
          : "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-neutral-800 underline underline-offset-2 hover:bg-neutral-100 hover:text-neutral-950"
      }
    >
      <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>See it on the website</span>
      {/* The accessible name starts with the visible words, so voice control matches it. */}
      <span className="sr-only">
        {name ? `: ${name}` : ""}, on {siteName} (opens in a new tab)
      </span>
    </a>
  );
}
