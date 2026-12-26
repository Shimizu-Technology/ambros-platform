import { useState } from "react";
import { ItemPhoto as CardItemPhoto, type CardPhoto } from "@ambros/current-cards";
import type { MediaRef, RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";
import { photoSources, type DrawnSize } from "../lib/photo";

/** The photo URL for an item, or null when it has neither a media URL nor a path. */
// eslint-disable-next-line react-refresh/only-export-components
export function itemImageSrc(item: RewardItem): string | null {
  if (item.image.url) return item.image.url;
  return item.image.path ? mediaUrl(item.image.path) : null;
}

/** Shirt artwork can run right up to the edges of the upload. */
// eslint-disable-next-line react-refresh/only-export-components
export function itemPhotoClass(item: RewardItem) {
  return item.category === "shirts" ? "paper-frame" : undefined;
}

// eslint-disable-next-line react-refresh/only-export-components
export function itemCardPhoto(item: RewardItem): CardPhoto {
  return {
    src: itemImageSrc(item),
    alt: item.image.alt,
    framed: item.image.framed,
    imageClassName: itemPhotoClass(item),
  };
}

/** An item photo on a flat tile: cut-outs sit inside (contain), framed photos fill (cover). */
export function ItemPhoto({
  item,
  className,
  children,
  decorative = true,
  drawn,
}: {
  item: RewardItem;
  className: string;
  children?: React.ReactNode;
  decorative?: boolean;
  drawn?: DrawnSize;
}) {
  if (drawn && item.image.sizes?.length) {
    return (
      <span className={`${className}${item.image.framed ? " fr" : ""}`}>
        <Photo
          className={itemPhotoClass(item)}
          media={decorative ? { ...item.image, alt: "" } : item.image}
          drawn={drawn}
        />
        {children}
      </span>
    );
  }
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
  drawn,
}: {
  media: MediaRef;
  className?: string;
  priority?: boolean;
  /** How wide it shows, when that isn't the Drop's hero (lib/photo.ts). */
  drawn?: DrawnSize;
}) {
  // A stored size can be gone while a cached feed still names it: then the photo's one address is
  // tried, once, because without sizes there is nothing left to drop.
  const [failed, setFailed] = useState<string>();
  const sources = media.url && failed === media.url ? {} : photoSources(media, drawn);
  return (
    <img
      className={className}
      {...sources}
      src={media.url ?? mediaUrl(media.path)}
      alt={media.alt}
      width={media.width}
      height={media.height}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      onError={sources.srcSet ? () => setFailed(media.url) : undefined}
      {...(priority ? { fetchPriority: "high" as const } : {})}
    />
  );
}
