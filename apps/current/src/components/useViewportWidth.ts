import { onLayoutResize } from "@ambros/ui-tokens";
import { useSyncExternalStore } from "react";

/**
 * The window's width, updated on resize and rotation. Pass it to a filter ChipRow's `activeKey`
 * so the selected chip comes back into view when the screen changes shape, never on a tap.
 */
export function useViewportWidth() {
  return useSyncExternalStore(onLayoutResize, () => document.documentElement.clientWidth);
}
