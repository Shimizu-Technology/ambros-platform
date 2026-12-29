/** A photo ready to show: `src` is a full URL, or null for the quiet placeholder. */
export interface CardPhoto {
  src: string | null;
  alt: string;
  /** A lifestyle photo that fills its tile (cover) instead of a cut-out on a flat tile (contain). */
  framed?: boolean;
  /** The primary shop category slug, including unsaved changes in the editor. */
  category?: string;
}

/** Give light shirt cutouts definition against the sand without framing the image. */
export function itemPhotoClass({ category }: Pick<CardPhoto, "category">) {
  return category === "shirts" ? "shirt-cutout" : undefined;
}
