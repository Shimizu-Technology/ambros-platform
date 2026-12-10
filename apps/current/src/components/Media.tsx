import type { MediaRef, RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";

/** The photo URL for an item, or null when it has neither a media URL nor a path. */
// eslint-disable-next-line react-refresh/only-export-components
export function itemImageSrc(item: RewardItem): string | null {
  if (item.image.url) return item.image.url;
  return item.image.path ? mediaUrl(item.image.path) : null;
}

/** An item photo on a flat tile: cut-outs sit inside (contain), framed photos fill (cover). */
export function ItemPhoto({
  item,
  className,
  children,
  decorative = true,
}: {
  item: RewardItem;
  className: string;
  children?: React.ReactNode;
  decorative?: boolean;
}) {
  const src = itemImageSrc(item);
  return (
    <span className={`${className}${item.image.framed ? " fr" : ""}`}>
      {src ? (
        <img src={src} alt={decorative ? "" : item.image.alt} loading="lazy" decoding="async" />
      ) : (
        // No publishable photo: a quiet placeholder, never a request for the media directory.
        <span
          className="ph-empty"
          role={decorative ? undefined : "img"}
          aria-label={decorative ? undefined : item.image.alt}
          data-testid="item-photo-placeholder"
        />
      )}
      {children}
    </span>
  );
}

export function Photo({
  media,
  className,
  priority = false,
}: {
  media: MediaRef;
  className?: string;
  priority?: boolean;
}) {
  return (
    <img
      className={className}
      src={media.url ?? mediaUrl(media.path)}
      alt={media.alt}
      width={media.width}
      height={media.height}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      {...(priority ? { fetchPriority: "high" as const } : {})}
    />
  );
}
