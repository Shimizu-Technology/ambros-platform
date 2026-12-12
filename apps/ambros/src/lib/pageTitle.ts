import { useEffect } from "react";
import { upsertMetaTag } from "./ogMeta";

export const SITE_TITLE = "Ambros Inc. — Generations serving Micronesia";

/** "Careers · Ambros Inc.", or the site title for the homepage (no page name). */
export function formatPageTitle(pageName?: string | null): string {
  const name = (pageName ?? "").trim();
  return name ? `${name} · Ambros Inc.` : SITE_TITLE;
}

/**
 * Gives every route its own browser-tab title, mirrored into og:title and twitter:title. Pass
 * null while a page is still loading to leave the current title alone.
 */
export function usePageTitle(pageName: string | null | undefined): void {
  useEffect(() => {
    if (pageName === null || typeof document === "undefined") return;
    const title = formatPageTitle(pageName);
    document.title = title;
    upsertMetaTag('meta[property="og:title"]', "property", "og:title", title);
    upsertMetaTag('meta[name="twitter:title"]', "name", "twitter:title", title);
  }, [pageName]);
}
