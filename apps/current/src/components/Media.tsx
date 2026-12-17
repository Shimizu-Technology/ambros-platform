import { ItemPhoto as CardItemPhoto, type CardPhoto } from "@ambros/current-cards";
import type { MediaRef, RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";
import { photoSources } from "../lib/photo";

/** The photo URL for an item, or null when it has neither a media URL nor a path. */
// eslint-disable-next-line react-refresh/only-export-components
export function itemImageSrc(item: RewardItem): string | null {
  if (item.image.url) return item.image.url;
  return item.image.path ? mediaUrl(item.image.path) : null;
}

/** The shared cards' photo (src, alt, framed) for an item. */
// eslint-disable-next-line react-refresh/only-export-components
export function itemCardPhoto(item: RewardItem): CardPhoto {
  return { src: itemImageSrc(item), alt: item.image.alt, framed: item.image.framed };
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
  return (
    <CardItemPhoto photo={itemCardPhoto(item)} className={className} decorative={decorative}>
      {children}
    </CardItemPhoto>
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
      {...photoSources(media)}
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
