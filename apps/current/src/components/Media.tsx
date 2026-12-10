import type { MediaRef, RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";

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
    <span className={`${className}${item.image.framed ? " fr" : ""}`}>
      <img
        src={mediaUrl(item.image.path)}
        alt={decorative ? "" : item.image.alt}
        loading="lazy"
        decoding="async"
      />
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
