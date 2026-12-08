export const AMBROS_PALETTE = {
  crimson: "#E22526",
  black: "#121212",
  white: "#FFFFFF",
  stone: "#F6F5F2",
  hairline: "#E4E2DD",
} as const;

export const CURRENT_GUAM_PALETTE = {
  white: "#FFFFFF",
  surface: "#F7F8F8",
  teal: "#27CCC0",
  mint: "#EEFBFA",
  charcoal: "#161616",
} as const;

export const MOTION = {
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  durationFastMs: 160,
  durationBaseMs: 260,
  durationSlowMs: 420,
} as const;

export type AmbrosColor = keyof typeof AMBROS_PALETTE;
export type CurrentGuamColor = keyof typeof CURRENT_GUAM_PALETTE;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }

  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function getMotionDuration(durationMs: number, reduced = prefersReducedMotion()): number {
  return reduced ? 0 : durationMs;
}
