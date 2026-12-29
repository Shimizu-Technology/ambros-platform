// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { categorySize, featuredSize, photoSources, rungSize } from "./photo";

const size = (name: string, width: number, height: number) => ({
  url: `https://media.test/${name}.webp`,
  width,
  height,
});
const STORED = [size("thumb", 480, 320), size("medium", 1200, 800), size("large", 2400, 1600)];
const photo = (sizes?: typeof STORED) => ({
  path: "",
  url: "https://media.test/one.jpg",
  sizes,
  alt: "",
});
const screen = (wide: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: wide, media: query }));
const files = (sizes?: typeof STORED) => photoSources(photo(sizes)).srcSet?.match(/\w+(?=\.webp)/g);

afterEach(() => vi.unstubAllGlobals());

describe("photoSources", () => {
  it("offers a phone everything but the large file, and a wide screen all of them", () => {
    screen(false);
    expect(files(STORED)).toEqual(["thumb", "medium"]);
    screen(true);
    expect(files(STORED)).toEqual(["thumb", "medium", "large"]);
  });

  it("leaves a photo with one file to its src", () => {
    screen(false);
    expect(photoSources(photo([]))).toEqual({});
    expect(photoSources(photo())).toEqual({});
  });

  it("still offers a phone the only file there is, whatever its size", () => {
    screen(false);
    expect(files([STORED[2]!])).toEqual(["large"]);
  });

  it("caps the featured reward at the largest offered width or 420px", () => {
    screen(true);
    const small = photo([size("small", 300, 200)]);
    expect(photoSources(small, featuredSize).sizes).toBe("min(300px, 74vw)");
    expect(photoSources(photo(STORED), featuredSize).sizes).toBe("min(420px, 74vw)");
  });

  it("caps desktop and phone category and ladder widths at the largest offered upload", () => {
    screen(true);
    const small = photo([size("small", 120, 80)]);
    expect(photoSources(small, categorySize).sizes).toBe("(min-width: 1024px) 120px, 48px");
    expect(photoSources(small, rungSize).sizes).toBe("(min-width: 1024px) 120px, min(120px, 28vw)");
    expect(photoSources(photo(STORED), categorySize).sizes).toBe("(min-width: 1024px) 360px, 48px");
    expect(photoSources(photo(STORED), rungSize).sizes).toContain("(min-width: 1024px) 240px,");
    screen(false);
    expect(photoSources(photo([size("tiny", 36, 24)]), categorySize).sizes).toBe(
      "(min-width: 1024px) 36px, 36px",
    );
  });

  it("says how wide the hero draws the photo, or the width it is given", () => {
    screen(false);
    expect(photoSources(photo(STORED)).sizes).toContain("clamp(440px, 60vh, 600px) * 1.5");
    expect(photoSources(photo(STORED), "96px").sizes).toBe("96px");
  });
});
