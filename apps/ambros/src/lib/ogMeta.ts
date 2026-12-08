export const DEFAULT_21_PLUS_OG_IMAGE_PATH = "/og-21-plus.png";

export function resolveNeutral21PlusOgImageUrl(): string {
  if (
    typeof window !== "undefined" &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin)
  ) {
    return `${window.location.origin.replace(/\/+$/, "")}${DEFAULT_21_PLUS_OG_IMAGE_PATH}`;
  }
  return DEFAULT_21_PLUS_OG_IMAGE_PATH;
}

export function upsertMetaTag(
  selector: string,
  attrName: "name" | "property",
  attrValue: string,
  content: string | null,
): () => void {
  if (typeof document === "undefined") return () => {};
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  const existed = Boolean(tag);
  const previousContent = tag?.getAttribute("content") ?? null;

  if (content === null) {
    if (tag) {
      tag.remove();
    }
    return () => {
      if (existed) {
        const restored = document.createElement("meta");
        restored.setAttribute(attrName, attrValue);
        if (previousContent !== null) {
          restored.setAttribute("content", previousContent);
        }
        document.head.appendChild(restored);
      }
    };
  }

  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attrName, attrValue);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);

  return () => {
    if (!tag) return;
    if (!existed) {
      tag.remove();
    } else if (previousContent === null) {
      tag.removeAttribute("content");
    } else {
      tag.setAttribute("content", previousContent);
    }
  };
}

export interface DocumentOgMetaOptions {
  title: string;
  description: string;
  ogImage: string | null;
}

/**
 * Applies document title + description + Open Graph tags and returns a cleanup
 * function that restores the previous document metadata on unmount.
 */
export function applyDocumentOgMeta({
  title,
  description,
  ogImage,
}: DocumentOgMetaOptions): () => void {
  if (typeof document === "undefined") return () => {};

  const previousTitle = document.title;
  document.title = title;

  const restoreDescription = upsertMetaTag(
    'meta[name="description"]',
    "name",
    "description",
    description,
  );
  const restoreOgTitle = upsertMetaTag('meta[property="og:title"]', "property", "og:title", title);
  const restoreOgDescription = upsertMetaTag(
    'meta[property="og:description"]',
    "property",
    "og:description",
    description,
  );
  const restoreOgImage = upsertMetaTag(
    'meta[property="og:image"]',
    "property",
    "og:image",
    ogImage,
  );

  return () => {
    document.title = previousTitle;
    restoreDescription();
    restoreOgTitle();
    restoreOgDescription();
    restoreOgImage();
  };
}
