import { onLayoutResize } from "@ambros/ui-tokens";
import { useEffect, useRef } from "react";

/** Keep a second tap on the same chip when filtering shortens a scrolled page. */
export function useFilterScroll() {
  const page = useRef<HTMLDivElement>(null);

  function holdScroll() {
    const el = page.current;
    if (!el || window.scrollY <= 0 || window.innerWidth >= 1024) return;
    // Only the space below the viewport can disappear without clamping scrollY.
    // Keep any extra space after the footer, never between it and the results.
    const below = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
    el.style.minHeight = `${Math.ceil(el.getBoundingClientRect().height - below)}px`;
  }

  useEffect(() => {
    const release = () => page.current?.style.removeProperty("min-height");
    window.addEventListener("scroll", release);
    const unsubscribe = onLayoutResize(release);
    return () => {
      window.removeEventListener("scroll", release);
      unsubscribe();
    };
  }, []);

  return { page, holdScroll };
}
