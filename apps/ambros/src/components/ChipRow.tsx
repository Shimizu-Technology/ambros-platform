import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaRole,
  type CSSProperties,
  type ReactNode,
} from "react";

interface ChipRowProps {
  children: ReactNode;
  label?: string;
  role?: AriaRole;
  inset?: string;
  className?: string;
  as?: "div" | "ul";
  /** Changes whenever the selection changes, so the active item is scrolled into view. */
  activeKey?: string | number | null;
  testId?: string;
}

/** Short groups wrap in place. Only long lists need scroll tracking and paging controls. */
export function ChipRow({ wrap, ...props }: ChipRowProps & { wrap?: boolean }) {
  if (!wrap) return <ScrollingChipRow {...props} />;
  const { as: Tag = "div", className = "", role = "group", label, testId, children } = props;
  return (
    <Tag
      className={`chip-row chip-row--wrap ${className}`.trim()}
      role={Tag === "ul" ? undefined : role}
      aria-label={label}
      data-chip-row="true"
      data-testid={testId}
    >
      {children}
    </Tag>
  );
}

/**
 * Long rows scroll horizontally. Items are at least 44px tall, the scrollbar
 * is hidden, items snap, an edge fade shows there is more to scroll, the active item is
 * scrolled into view, and the row bleeds to the gutter so the first item lines up with the
 * page text while the last item can peek past the edge.
 *
 * With a mouse or trackpad (CSS `pointer: fine`), scroll buttons follow the row so visitors
 * who can't swipe can still reach every item without obscuring the chips.
 * Touch screens hide them and keep the swipe and the fade.
 *
 * `inset` is the padding the row bleeds into: the page gutter by default, or a card's own
 * padding (for example "24px") when the row sits inside a card.
 */
function ScrollingChipRow({
  children,
  label,
  role = "group",
  inset = "var(--gutter)",
  className = "",
  as = "div",
  activeKey,
  testId,
}: ChipRowProps) {
  const ref = useRef<HTMLElement | null>(null);
  const startButton = useRef<HTMLButtonElement | null>(null);
  const endButton = useRef<HTMLButtonElement | null>(null);
  const rowId = useId();
  // Which scroll button had focus when the row last measured: by the time a button unmounts,
  // focus has already left it.
  const focusedEdge = useRef<"start" | "end" | null>(null);
  const [fade, setFade] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { start: el.scrollLeft > 2, end: max - el.scrollLeft > 2 };
    const focused = typeof document === "undefined" ? null : document.activeElement;
    focusedEdge.current =
      focused && focused === endButton.current
        ? "end"
        : focused && focused === startButton.current
          ? "start"
          : null;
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

  // Reveal after the first button narrows the track. Paging to another edge
  // must not pull the row back to the selected item.
  const hasScrollButtons = fade.start || fade.end;
  useLayoutEffect(() => {
    revealActive();
  }, [activeKey, hasScrollButtons, revealActive]);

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

  // A scroll button disappears once its edge is reached; if it had focus, hand focus to the other
  // button (or, with none left, to the row's first or last item) so keyboard users keep their place.
  // A layout effect, so focus moves in the same commit that removes the button: never a painted
  // frame with focus on <body>, and nothing else can take focus in between.
  useLayoutEffect(() => {
    const edge = focusedEdge.current;
    if (!edge) return;
    const items = ref.current
      ? Array.from(ref.current.querySelectorAll<HTMLElement>("a, button"))
      : [];
    if (edge === "end" && !fade.end) {
      focusedEdge.current = null;
      (startButton.current ?? items[items.length - 1])?.focus();
    } else if (edge === "start" && !fade.start) {
      focusedEdge.current = null;
      (endButton.current ?? items[0])?.focus();
    }
  }, [fade]);

  const scrollByPage = (direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: direction * Math.max(120, el.clientWidth * 0.8),
      behavior: reduce ? "auto" : "smooth",
    });
  };

  const Tag = as;
  const style = { "--chip-row-inset": inset } as CSSProperties;
  const name = label ?? "Row";
  return (
    <div className="chip-row-frame">
      <Tag
        ref={(node: HTMLElement | null) => {
          ref.current = node;
        }}
        id={rowId}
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
      {fade.start ? (
        <button
          ref={(node) => {
            startButton.current = node;
          }}
          type="button"
          className="chip-row-scroll chip-row-scroll--start"
          aria-controls={rowId}
          aria-label={`${name}: scroll left`}
          data-testid={testId ? `${testId}-scroll-start` : undefined}
          onClick={() => scrollByPage(-1)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
      {fade.end ? (
        <button
          ref={(node) => {
            endButton.current = node;
          }}
          type="button"
          className="chip-row-scroll chip-row-scroll--end"
          aria-controls={rowId}
          aria-label={`${name}: scroll right`}
          data-testid={testId ? `${testId}-scroll-end` : undefined}
          onClick={() => scrollByPage(1)}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
