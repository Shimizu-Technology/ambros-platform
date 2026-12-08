import { describe, expect, it } from "vitest";
import { AMBROS_PALETTE, CURRENT_GUAM_PALETTE, MOTION, getMotionDuration } from "./index";

describe("@ambros/ui-tokens", () => {
  it("defines the locked Ambros Inc. brand palette", () => {
    expect(AMBROS_PALETTE).toEqual({
      crimson: "#E22526",
      black: "#121212",
      white: "#FFFFFF",
      stone: "#F6F5F2",
      hairline: "#E4E2DD",
    });
  });

  it("defines the locked Current Guam palette", () => {
    expect(CURRENT_GUAM_PALETTE).toEqual({
      white: "#FFFFFF",
      surface: "#F7F8F8",
      teal: "#27CCC0",
      mint: "#EEFBFA",
      charcoal: "#161616",
    });
  });

  it("defines the shared motion curve and reduced-motion duration helper", () => {
    expect(MOTION.easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
    expect(getMotionDuration(MOTION.durationBaseMs, false)).toBe(260);
    expect(getMotionDuration(MOTION.durationBaseMs, true)).toBe(0);
  });
});
