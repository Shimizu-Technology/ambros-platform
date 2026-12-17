import { createElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useHydrated } from "../lib/hydration";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Arms the quiet fade-up once per page load (only when IntersectionObserver exists). */
export function armReveal() {
  if (typeof document === "undefined" || typeof IntersectionObserver === "undefined") return;
  if (prefersReducedMotion()) return;
  document.documentElement.classList.add("reveal-armed");
}

/**
 * One quiet fade-up per block: 12px, 400ms, ease-out, once. Content is visible without
 * IntersectionObserver and under reduced motion (the CSS only hides it while armed).
 */
export function Reveal({
  as = "div",
  className,
  children,
  id,
}: {
  as?: "div" | "section" | "li" | "ul" | "ol" | "figure" | "article";
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const hydrated = useHydrated();
  const [prerendered] = useState(!hydrated);
  const [shown, setShown] = useState(
    () => hydrated && (typeof IntersectionObserver === "undefined" || prefersReducedMotion()),
  );

  // A prerendered block the visitor can already see stays put: fading it in now would blank
  // text they are reading. The class goes on directly so it is there before armReveal runs.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!prerendered || !el) return;
    const { top, bottom } = el.getBoundingClientRect();
    if (top >= window.innerHeight || bottom <= 0) return;
    el.classList.add("in");
    setShown(true);
  }, [prerendered]);

  useEffect(() => {
    if (shown) return;
    if (typeof IntersectionObserver === "undefined" || prefersReducedMotion()) {
      setShown(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);

  return createElement(
    as,
    {
      ref,
      id,
      "data-reveal": "",
      className: [className, shown ? "in" : ""].filter(Boolean).join(" ") || undefined,
    },
    children,
  );
}
