import type { Promotion } from "../data/types";

/** Every share action carries this forward advisory (spec §4, p2.03). */
export const SHARE_ADVISORY = "Please don't share with anyone under 21";
export const DEFAULT_OG_IMAGE_PATH = "/og-default.png";
export const DEFAULT_OG_DESCRIPTION = "21+ · Enjoy responsibly.";
export const DEFAULT_OG_IMAGE_ALT = "Current Guam. 21+ · Enjoy responsibly.";

export function promoPath(promo: Pick<Promotion, "slug">): string | null {
  return promo.slug ? `/promos/${encodeURIComponent(promo.slug)}` : null;
}

export function promoShareUrl(promo: Pick<Promotion, "slug">, origin: string): string {
  return `${origin.replace(/\/+$/, "")}${promoPath(promo) ?? "/"}`;
}

/**
 * The social card for a promo: its approved hero, else the default "21+ · Enjoy responsibly"
 * card. A promo without `og_image_approved` never puts its photo on a shared link.
 */
export function promoOg(promo: Promotion, origin: string) {
  const og = promo.og;
  const approved = og && !og.defaultCard && og.imageUrl ? og.imageUrl : null;
  return {
    title: og?.title ?? `${promo.title} · Current Guam`,
    description: approved ? (og?.description ?? DEFAULT_OG_DESCRIPTION) : DEFAULT_OG_DESCRIPTION,
    image: approved ?? `${origin.replace(/\/+$/, "")}${DEFAULT_OG_IMAGE_PATH}`,
    imageAlt: approved ? (og?.imageAlt ?? promo.title) : DEFAULT_OG_IMAGE_ALT,
    url: promoShareUrl(promo, origin),
    defaultCard: !approved,
  };
}

const OG_PROPERTIES = ["og:title", "og:description", "og:image", "og:image:alt", "og:url"] as const;

/**
 * Points the page's Open Graph tags at this promo while its sheet is open, and returns a function
 * that puts the previous values back.
 */
export function applyPromoOg(doc: Document, promo: Promotion, origin: string): () => void {
  const card = promoOg(promo, origin);
  const values: Record<(typeof OG_PROPERTIES)[number], string> = {
    "og:title": card.title,
    "og:description": card.description,
    "og:image": card.image,
    "og:image:alt": card.imageAlt,
    "og:url": card.url,
  };
  const previous: { el: HTMLMetaElement; content: string | null; created: boolean }[] = [];
  for (const property of OG_PROPERTIES) {
    let el = doc.head.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
    const created = !el;
    if (!el) {
      el = doc.createElement("meta");
      el.setAttribute("property", property);
      doc.head.appendChild(el);
    }
    previous.push({ el, content: el.getAttribute("content"), created });
    el.setAttribute("content", values[property]);
  }
  return () => {
    for (const { el, content, created } of previous) {
      if (created) el.remove();
      else if (content !== null) el.setAttribute("content", content);
    }
  };
}

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

interface ShareNavigator {
  share?: (data: ShareData) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
}

/** Native share sheet when there is one, else copy the link. The text carries the advisory. */
export async function sharePromotion(
  promo: Promotion,
  origin: string,
  nav: ShareNavigator = typeof navigator === "undefined" ? {} : navigator,
): Promise<ShareOutcome> {
  const url = promoShareUrl(promo, origin);
  const text = `${promo.title}. 21+ · Enjoy responsibly. ${SHARE_ADVISORY}.`;
  if (typeof nav.share === "function") {
    try {
      await nav.share({ title: promo.title, text, url });
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return "cancelled";
    }
  }
  try {
    if (!nav.clipboard) return "failed";
    await nav.clipboard.writeText(`${text} ${url}`);
    return "copied";
  } catch {
    return "failed";
  }
}
