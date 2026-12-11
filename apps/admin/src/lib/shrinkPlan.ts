/**
 * What the browser does with a photo before sending it (slice M-Q1). The server keeps nothing
 * larger than 2400px on the long side (MediaImageProcessor's "large" size), so a phone photo is
 * shrunk to that first: about 5 times less to send over island LTE, and much less for the server
 * to decode. The server still checks and processes every file the same way.
 *
 * - JPEG: shrunk to 2400px and saved again at quality 0.84, unless it's already 2400px or less and
 *   2 MB or less.
 * - PNG: kept as it is (logos need their transparency) unless it's larger than 2400px; then it's
 *   shrunk and stays a PNG.
 * - WebP: always sent as it is (it may be transparent, and Safari can't save WebP from a canvas).
 * - HEIC (iPhone): turned into a JPEG where the browser can open it (Safari); elsewhere the
 *   original goes up and the server reads it as before.
 *
 * Pure functions only: the worker (downscale.worker.ts) and the main-thread fallback
 * (downscale.ts) share them.
 */
export const SHRINK_MAX_SIDE = 2400;
export const SHRINK_JPEG_QUALITY = 0.84;
/** A JPEG this small that's already 2400px or less goes up as it is. */
export const SHRINK_KEEP_BYTES = 2 * 1024 * 1024;

export type ShrinkKind = "jpeg" | "png" | "webp" | "heic" | "other";

export function shrinkKind(contentType: string): ShrinkKind {
  switch (contentType) {
    case "image/jpeg":
      return "jpeg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
    case "image/heif":
      return "heic";
    default:
      return "other";
  }
}

/** Whether to open the photo at all: WebP (and anything unknown) is always sent as it is. */
export function shouldTryShrink(contentType: string): boolean {
  const kind = shrinkKind(contentType);
  return kind === "jpeg" || kind === "png" || kind === "heic";
}

export type ShrinkPlan =
  | { action: "keep" }
  | { action: "encode"; type: "image/jpeg" | "image/png"; width: number; height: number };

/** The photo's new size: the long side at most `maxSide`, the shape kept, never upscaled. */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number = SHRINK_MAX_SIDE,
): { width: number; height: number } {
  const long = Math.max(width, height);
  const scale = long > maxSide ? maxSide / long : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** What to do with a photo once it's open and its size (after its EXIF turn) is known. */
export function shrinkPlan(photo: {
  contentType: string;
  size: number;
  width: number;
  height: number;
}): ShrinkPlan {
  const { width, height } = photo;
  if (!(width > 0) || !(height > 0)) return { action: "keep" };
  const kind = shrinkKind(photo.contentType);
  const long = Math.max(width, height);
  const fitted = fitWithin(width, height);
  switch (kind) {
    case "jpeg":
      if (long <= SHRINK_MAX_SIDE && photo.size <= SHRINK_KEEP_BYTES) return { action: "keep" };
      return { action: "encode", type: "image/jpeg", ...fitted };
    case "png":
      if (long <= SHRINK_MAX_SIDE) return { action: "keep" };
      return { action: "encode", type: "image/png", ...fitted };
    case "heic":
      return { action: "encode", type: "image/jpeg", ...fitted };
    default:
      return { action: "keep" };
  }
}

/**
 * Whether to send the shrunk file instead of the original: only when it's actually smaller. (An
 * iPhone HEIC turned into a JPEG is usually smaller too; when it isn't, the original goes up and
 * the server reads it as before.)
 */
export function shrunkIsSmaller(originalBytes: number, shrunkBytes: number): boolean {
  return shrunkBytes > 0 && shrunkBytes < originalBytes;
}

/** "IMG_8791.HEIC" as "IMG_8791.jpg" when it's sent as a JPEG. */
export function shrunkName(name: string, type: "image/jpeg" | "image/png"): string {
  const extension = type === "image/png" ? "png" : "jpg";
  const base = name.replace(/\.[^./\\]+$/, "");
  return `${base || "photo"}.${extension}`;
}
