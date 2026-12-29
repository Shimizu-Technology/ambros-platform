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

/** Mobile browser chrome can change even svh. Take a new reading on rotation
 * (width change), or on any real desktop resize. Fixed UI still uses dvh. */
export function onLayoutResize(update: () => void) {
  let width = document.documentElement.clientWidth;
  const resize = () => {
    const nextWidth = document.documentElement.clientWidth;
    // Pinch zoom changes visual dimensions. Height-only iPad window resizes
    // are intentionally ignored too, since they look like toolbar movement.
    if (
      window.matchMedia?.("(pointer: coarse)").matches &&
      (width === nextWidth || (window.visualViewport?.scale ?? 1) > 1)
    )
      return;
    width = nextWidth;
    update();
  };
  window.addEventListener("resize", resize);
  return () => window.removeEventListener("resize", resize);
}

export function installViewportHeight(breakpoints: Record<string, number>) {
  const root = document.documentElement;
  function update() {
    const height = window.innerHeight;
    root.style.setProperty("--vh-stable", `${height}px`);
    for (const [name, max] of Object.entries(breakpoints)) {
      root.toggleAttribute(`data-${name}`, height <= max);
    }
  }
  update();
  root.setAttribute("data-viewport-ready", "");
  return onLayoutResize(update);
}

export function layoutHeight() {
  return (
    parseFloat(document.documentElement.style.getPropertyValue("--vh-stable")) || window.innerHeight
  );
}
