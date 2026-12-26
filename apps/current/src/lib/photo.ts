import type { MediaRef } from "../data/types";

export type DrawnSize = string | ((available: number) => string);

/** Where the Drop turns into two columns (app.css). */
const WIDE = "(min-width: 1024px)";

const capped = (available: number, limit: number) => `${Math.min(available, limit)}px`;

/** The Home feature and its matching ladder step reuse one download. */
export const featuredSize = (available: number) => `min(${capped(available, 420)}, 74vw)`;
export const categorySize = (available: number) =>
  `${WIDE} ${capped(available, 360)}, ${capped(available, 48)}`;
export const rungSize = (available: number) =>
  `${WIDE} ${capped(available, 240)}, min(${available}px, 28vw)`;

/**
 * The longest file a phone is offered. A browser takes the first file with a pixel for every screen
 * pixel, and on a 3x phone that is the 2400 px one: several times the weight, for detail nobody can
 * see at that size.
 */
const PHONE_LONGEST = 1600;

/** The Drop photo fills its frame, so a wide photo is drawn as wide as the frame's height makes it. */
const heroWidth = (shape: number) =>
  `${WIDE} max(59vw, min(100vh, 960px) * ${shape}), max(100vw, clamp(440px, 60vh, 600px) * ${shape})`;

/**
 * `srcSet` and `sizes` for a photo the API has stored at several sizes, or nothing for a photo with
 * one file. `drawn` is how wide it shows, when that isn't the Drop's hero. The promo sheet keeps the
 * hero's width, so the same file serves both.
 */
export function photoSources(
  media: MediaRef,
  drawn?: DrawnSize,
): { srcSet?: string; sizes?: string } {
  const all = media.sizes ?? [];
  const wide = window.matchMedia?.(WIDE).matches ?? true;
  const phone = all.filter((s) => Math.max(s.width, s.height) <= PHONE_LONGEST);
  const files = wide || !phone.length ? all : phone;
  const largest = files.at(-1);
  if (!largest) return {};
  // Width descriptors make sizes the intrinsic CSS width, even for a single small upload.
  const sizes = typeof drawn === "function" ? drawn(largest.width) : drawn;
  return {
    srcSet: files.map((s) => `${s.url} ${s.width}w`).join(", "),
    sizes: sizes ?? heroWidth(+(largest.width / largest.height).toFixed(3)),
  };
}

/** Starts a photo's download before the page that shows it is drawn. The page reuses it. */
export function requestPhoto(media: MediaRef) {
  if (!media.url) return;
  const { srcSet, sizes } = photoSources(media);
  const image = new Image();
  image.fetchPriority = "high";
  if (srcSet && sizes) {
    image.sizes = sizes;
    image.srcset = srcSet;
  }
  image.src = media.url;
}
