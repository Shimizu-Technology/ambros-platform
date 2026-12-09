// Ported from apps/ambros/src/components/ChipRow.tsx (same behaviour; keep the two in step).
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type AriaRole,
  type CSSProperties,
  type ReactNode,
} from "react";

/**
 * One horizontally scrolling row of chips, filters, tags or sub-navigation links (Shimizu
 * frontend-design rule: chip groups never wrap). Items are at least 44px tall, the scrollbar
 * is hidden, items snap, an edge fade shows there is more to scroll, the active item is
 * scrolled into view, and the row bleeds to the gutter so the first item lines up with the
 * page text while the last item can peek past the edge.
 *
 * `inset` is the padding the row bleeds into: the page gutter by default, or a card's own
 * padding (for example "24px") when the row sits inside a card.
 */
export function ChipRow({
  children,
  label,
  role = "group",
  inset = "var(--g)",
  className = "",
  as = "div",
  activeKey,
  testId,
}: {
  children: ReactNode;
  label?: string;
  role?: AriaRole;
  inset?: string;
  className?: string;
  as?: "div" | "ul";
  /** Changes whenever the selection changes, so the active item is scrolled into view. */
  activeKey?: string | number | null;
  testId?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [fade, setFade] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { start: el.scrollLeft > 2, end: max - el.scrollLeft > 2 };
    setFade((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [measure]);

  // Bring the selected item into view inside the row (never scrolls the page vertically).
  // A row with several pressed toggles marks the one that just changed with
  // `data-chip-active`, which wins over the first pressed item.
  const revealActive = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const active =
      el.querySelector<HTMLElement>('[data-chip-active="true"]') ??
      el.querySelector<HTMLElement>(
        '[aria-pressed="true"], [aria-selected="true"], [aria-current="page"], [aria-current="true"], [data-active="true"]',
      );
    if (!active) return;
    const pad = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const left = active.offsetLeft;
    const right = left + active.offsetWidth;
    if (left - pad < el.scrollLeft || right + pad > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = Math.max(0, left - pad);
    }
    measure();
  }, [measure]);

  useLayoutEffect(() => {
    revealActive();
  }, [activeKey, revealActive]);

  // Items can arrive after mount (for example divisions loading from the API), so check again
  // whenever the row's children change.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) revealActive();
    });
    observer.observe(el, { childList: true });
    return () => observer.disconnect();
  }, [revealActive]);

  const Tag = as;
  const style = { "--chip-row-inset": inset } as CSSProperties;
  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        ref.current = node;
      }}
      className={`chip-row flex-nowrap ${className}`.trim()}
      role={as === "ul" ? undefined : role}
      aria-label={label}
      data-scroll-row="true"
      data-chip-row="true"
      data-fade-start={fade.start ? "true" : "false"}
      data-fade-end={fade.end ? "true" : "false"}
      data-testid={testId}
      style={style}
    >
      {children}
    </Tag>
  );
}
