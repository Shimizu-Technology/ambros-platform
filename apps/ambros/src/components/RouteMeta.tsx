import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { isNoindexActive, subscribeNoindex } from "../lib/noindex";
import { upsertMetaTag } from "../lib/ogMeta";
import {
  DEFAULT_DESCRIPTION,
  canonicalUrlFor,
  normalizeSiteUrl,
  resolveRouteMeta,
} from "../lib/routeMeta";

const SITE_URL = normalizeSiteUrl(typeof __SITE_URL__ === "string" ? __SITE_URL__ : null);

/** Sets (or, with null, removes) the canonical link; returns the restore for unmount. */
function setCanonical(href: string | null): () => void {
  const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const previous = existing?.getAttribute("href") ?? null;
  let link = existing;
  if (!href) {
    existing?.remove();
  } else {
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.appendChild(link);
    }
    link.href = href;
  }
  return () => {
    if (existing && previous !== null) {
      existing.setAttribute("href", previous);
      if (!existing.isConnected) document.head.appendChild(existing);
    } else if (link && link !== existing) {
      link.remove();
    }
  };
}

/**
 * Keeps the description, canonical link and og:url in step with the route as visitors navigate
 * (titles come from usePageTitle). Brand and event detail pages refine theirs once loaded.
 * Noindex routes and pages never get a canonical link.
 */
export function RouteMeta() {
  const { pathname } = useLocation();
  // A page that asks for noindex (tobacco, a brand or event that isn't found, an ended event)
  // names no canonical page either.
  const noindex = useSyncExternalStore(subscribeNoindex, isNoindexActive, isNoindexActive);

  useEffect(() => {
    const entry = resolveRouteMeta(pathname);
    const description = entry?.description ?? DEFAULT_DESCRIPTION;
    const canonical = noindex ? null : canonicalUrlFor(SITE_URL, pathname);
    const restores = [
      upsertMetaTag('meta[name="description"]', "name", "description", description),
      upsertMetaTag('meta[property="og:description"]', "property", "og:description", description),
      upsertMetaTag('meta[name="twitter:description"]', "name", "twitter:description", description),
      upsertMetaTag('meta[property="og:url"]', "property", "og:url", canonical),
      setCanonical(canonical),
    ];
    return () => {
      for (const restore of restores.reverse()) restore();
    };
  }, [pathname, noindex]);

  return null;
}
