import { describe, expect, it } from "vitest";
import { assertCurrentMediaBase } from "../buildGuard";

describe("admin build guard (buildGuard.ts, run by vite.config.ts)", () => {
  const CDN = "https://media.example.test";
  it("builds preview by default and production with a real CDN", () => {
    expect(assertCurrentMediaBase({}, "production")).toBe("preview");
    expect(assertCurrentMediaBase({ PLATFORM_MODE: "preview" }, "production")).toBe("preview");
    expect(
      assertCurrentMediaBase(
        { PLATFORM_MODE: "production", VITE_CURRENT_MEDIA_BASE_URL: CDN },
        "production",
      ),
    ).toBe("production");
  });

  it("fails closed on a typo or a disagreeing VITE_PLATFORM_MODE", () => {
    expect(() => assertCurrentMediaBase({ PLATFORM_MODE: "prod" }, "production")).toThrow(
      /must be "preview" or "production"/,
    );
    expect(() =>
      assertCurrentMediaBase(
        { PLATFORM_MODE: "preview", VITE_PLATFORM_MODE: "production" },
        "production",
      ),
    ).toThrow(/disagree/);
  });

  it("refuses a production build without a production media CDN", () => {
    for (const base of [
      undefined,
      "",
      "http://media.example.test",
      "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com",
      "not a url",
    ]) {
      expect(() =>
        assertCurrentMediaBase(
          { PLATFORM_MODE: "production", VITE_CURRENT_MEDIA_BASE_URL: base },
          "production",
        ),
      ).toThrow(/VITE_CURRENT_MEDIA_BASE_URL/);
    }
  });
});
