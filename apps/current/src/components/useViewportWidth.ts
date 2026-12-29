import { useSyncExternalStore } from "react";

function watchWidth(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/**
 * The window's width, updated on resize and rotation. Pass it to a filter ChipRow's `activeKey`
 * so the selected chip comes back into view when the screen changes shape, never on a tap.
 */
export function useViewportWidth() {
  return useSyncExternalStore(watchWidth, () => window.innerWidth);
}
