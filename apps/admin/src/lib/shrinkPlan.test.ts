import { describe, expect, it } from "vitest";
import {
  SHRINK_KEEP_BYTES,
  SHRINK_MAX_SIDE,
  fitWithin,
  shouldTryShrink,
  shrinkPlan,
  shrunkIsSmaller,
  shrunkName,
} from "./shrinkPlan";

const MB = 1024 * 1024;

describe("shrinkPlan (slice M-Q1)", () => {
  it("shrinks a phone JPEG to 2400px on the long side, keeping its shape", () => {
    expect(
      shrinkPlan({ contentType: "image/jpeg", size: 7.6 * MB, width: 4032, height: 3024 }),
    ).toEqual({ action: "encode", type: "image/jpeg", width: 2400, height: 1800 });
    // Portrait, after its EXIF turn: the long side is the height.
    expect(
      shrinkPlan({ contentType: "image/jpeg", size: 5 * MB, width: 3024, height: 4032 }),
    ).toEqual({ action: "encode", type: "image/jpeg", width: 1800, height: 2400 });
  });

  it("sends a JPEG that's already small as it is", () => {
    expect(
      shrinkPlan({ contentType: "image/jpeg", size: SHRINK_KEEP_BYTES, width: 2400, height: 1600 }),
    ).toEqual({ action: "keep" });
  });

  it("saves a heavy JPEG again even when it's 2400px or less, without making it bigger", () => {
    expect(
      shrinkPlan({ contentType: "image/jpeg", size: 3 * MB, width: 2000, height: 1500 }),
    ).toEqual({ action: "encode", type: "image/jpeg", width: 2000, height: 1500 });
  });

  it("keeps a PNG (and its transparency) unless it's larger than 2400px, then it stays a PNG", () => {
    expect(
      shrinkPlan({ contentType: "image/png", size: 9 * MB, width: 2400, height: 900 }),
    ).toEqual({ action: "keep" });
    expect(
      shrinkPlan({ contentType: "image/png", size: 9 * MB, width: 4800, height: 1200 }),
    ).toEqual({ action: "encode", type: "image/png", width: 2400, height: 600 });
  });

  it("never opens or changes a WebP, whatever its size", () => {
    expect(shouldTryShrink("image/webp")).toBe(false);
    expect(
      shrinkPlan({ contentType: "image/webp", size: 20 * MB, width: 6000, height: 4000 }),
    ).toEqual({ action: "keep" });
  });

  it("turns an iPhone HEIC the browser can open into a JPEG", () => {
    expect(shouldTryShrink("image/heic")).toBe(true);
    expect(shouldTryShrink("image/heif")).toBe(true);
    expect(
      shrinkPlan({ contentType: "image/heic", size: 2 * MB, width: 4032, height: 3024 }),
    ).toEqual({ action: "encode", type: "image/jpeg", width: 2400, height: 1800 });
    expect(
      shrinkPlan({ contentType: "image/heic", size: 1 * MB, width: 1200, height: 900 }),
    ).toEqual({ action: "encode", type: "image/jpeg", width: 1200, height: 900 });
  });

  it("keeps the original when the size can't be read, or the type is unknown", () => {
    expect(shrinkPlan({ contentType: "image/jpeg", size: 9 * MB, width: 0, height: 0 })).toEqual({
      action: "keep",
    });
    expect(shouldTryShrink("image/gif")).toBe(false);
    expect(
      shrinkPlan({ contentType: "image/gif", size: 9 * MB, width: 5000, height: 5000 }),
    ).toEqual({ action: "keep" });
  });

  it("never upscales, and never makes a side zero", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10_000, 3)).toEqual({ width: SHRINK_MAX_SIDE, height: 1 });
  });

  it("sends the shrunk file only when it's smaller", () => {
    expect(shrunkIsSmaller(5 * MB, 1 * MB)).toBe(true);
    expect(shrunkIsSmaller(1 * MB, 1 * MB)).toBe(false);
    expect(shrunkIsSmaller(1 * MB, 0)).toBe(false);
  });

  it("renames the file for its new type", () => {
    expect(shrunkName("IMG_8791.HEIC", "image/jpeg")).toBe("IMG_8791.jpg");
    expect(shrunkName("IMG_8791.jpeg", "image/jpeg")).toBe("IMG_8791.jpg");
    expect(shrunkName("logo.png", "image/png")).toBe("logo.png");
    expect(shrunkName("harbor.at.dawn.jpg", "image/jpeg")).toBe("harbor.at.dawn.jpg");
    expect(shrunkName(".heic", "image/jpeg")).toBe("photo.jpg");
  });
});
