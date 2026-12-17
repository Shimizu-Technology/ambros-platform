import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False while the build prerenders the page and while React hydrates that HTML, true on every
 * other render. Anything read from the browser (reduced motion, IntersectionObserver, the clock)
 * has to wait for it, or the first client render would differ from the prerendered HTML.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
