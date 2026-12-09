import { createElement, useEffect, useRef, useState, type ReactNode } from "react";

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
  const [shown, setShown] = useState(
    () => typeof IntersectionObserver === "undefined" || prefersReducedMotion(),
  );

  useEffect(() => {
    if (shown) return;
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
