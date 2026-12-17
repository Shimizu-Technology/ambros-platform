import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useHydrated } from "../lib/hydration";
import type { PublicMediaAsset } from "../lib/siteSettings";
import { ArchivalWarehousePlate, HarmonHqPlate } from "./BrandMarks";

interface ThenNowSplitProps {
  thenLabel: string;
  nowLabel: string;
  thenMedia: PublicMediaAsset | null;
  nowMedia: PublicMediaAsset | null;
  reducedMotionOverride?: boolean;
  className?: string;
}

function detectReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Full-width then/now drag (ported from mockups-v4 site.js `thenNow`): pointer and touch drag
 * anywhere on the photo, keyboard arrows on the handle (Shift = bigger steps, Home/End), and
 * a one-time nudge when it scrolls into view. Reduced motion gets a static side-by-side pair.
 */
export function ThenNowSplit({
  thenLabel,
  nowLabel,
  thenMedia,
  nowMedia,
  reducedMotionOverride,
  className,
}: ThenNowSplitProps) {
  const hydrated = useHydrated();
  const [percent, setPercent] = useState<number>(50);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [prefersReduced, setPrefersReduced] = useState<boolean>(
    () => reducedMotionOverride ?? (hydrated && detectReducedMotion()),
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const touched = useRef<boolean>(false);
  const rafRef = useRef<number>(0);
  const pendingX = useRef<number | null>(null);

  useEffect(() => {
    if (typeof reducedMotionOverride === "boolean") {
      setPrefersReduced(reducedMotionOverride);
      return;
    }
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReduced(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReduced(event.matches);
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [reducedMotionOverride]);

  const computePercentFromClientX = useCallback((clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return 50;
    }
    return clampPercent(((clientX - rect.left) / rect.width) * 100);
  }, []);

  // One pointer update per frame keeps drags on long pages smooth.
  const queue = useCallback(
    (clientX: number) => {
      pendingX.current = clientX;
      if (rafRef.current || typeof requestAnimationFrame !== "function") {
        if (typeof requestAnimationFrame !== "function")
          setPercent(computePercentFromClientX(clientX));
        return;
      }
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        if (pendingX.current !== null) setPercent(computePercentFromClientX(pendingX.current));
      });
    },
    [computePercentFromClientX],
  );

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // A one-time nudge shows the photo can be dragged.
  useEffect(() => {
    if (prefersReduced || typeof IntersectionObserver === "undefined") return;
    const el = containerRef.current;
    if (!el) return;
    let frame = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        io.disconnect();
        const keys = [50, 36, 62, 50];
        const t0 = performance.now() + 350;
        const dur = 1500;
        const step = (now: number) => {
          if (touched.current) return;
          const t = Math.min(1, Math.max(0, (now - t0) / dur));
          const seg = Math.min(keys.length - 2, Math.floor(t * (keys.length - 1)));
          const local = t * (keys.length - 1) - seg;
          setPercent(keys[seg]! + (keys[seg + 1]! - keys[seg]!) * easeInOut(local));
          if (t < 1) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [prefersReduced]);

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (activePointerId.current !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    activePointerId.current = event.pointerId;
    touched.current = true;
    setIsDragging(true);

    const captureTarget = containerRef.current;
    if (captureTarget && typeof captureTarget.setPointerCapture === "function") {
      try {
        captureTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure in synthetic environments
      }
    }
    queue(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    queue(event.clientX);
  };

  // Drop any queued frame so it cannot overwrite the final position after the pointer ends.
  const cancelQueued = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    pendingX.current = null;
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
    cancelQueued();
    setIsDragging(false);
    setPercent(computePercentFromClientX(event.clientX));
  };

  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
    cancelQueued();
    setIsDragging(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 20 : 5;
    let nextValue: number | null = null;

    if (event.key === "ArrowLeft") {
      nextValue = clampPercent(percent - step);
    } else if (event.key === "ArrowRight") {
      nextValue = clampPercent(percent + step);
    } else if (event.key === "Home") {
      nextValue = 0;
    } else if (event.key === "End") {
      nextValue = 100;
    }

    if (nextValue === null) return;
    event.preventDefault();
    touched.current = true;
    setPercent(Math.round(nextValue));
  };

  const renderThen = (className: string) =>
    thenMedia?.url ? (
      <img
        className={className}
        src={thenMedia.url}
        alt={thenMedia.alt_text}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    ) : (
      <div className={`tn-plate ${className}`}>
        <ArchivalWarehousePlate />
      </div>
    );

  const renderNow = (className: string) =>
    nowMedia?.url ? (
      <img
        className={className}
        src={nowMedia.url}
        alt={nowMedia.alt_text}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    ) : (
      <div className={`tn-plate ${className}`}>
        <HarmonHqPlate />
      </div>
    );

  // Reduced-motion fallback: static side-by-side comparison
  if (prefersReduced) {
    return (
      <div className={className} data-compare-mode="side-by-side">
        <div
          className="tn-static"
          role="group"
          aria-label={`Side-by-side comparison of ${thenLabel} and ${nowLabel}`}
        >
          <figure>
            {renderThen("tn-then")}
            <figcaption className="tn-tag l">{thenLabel}</figcaption>
          </figure>
          <figure>
            {renderNow("tn-now")}
            <figcaption className="tn-tag r">{nowLabel}</figcaption>
          </figure>
        </div>
      </div>
    );
  }

  const roundedPercent = Math.round(percent);

  return (
    <div className={className} data-compare-mode="interactive">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerCancel}
        className={`tn ambros-compare${isDragging ? " dragging is-dragging" : ""}`}
        data-testid="then-now"
        data-drag-area=""
      >
        {renderNow("tn-now")}
        <div
          className="tn-then-layer"
          style={{ clipPath: `inset(0 ${(100 - percent).toFixed(2)}% 0 0)` }}
        >
          {renderThen("tn-then")}
        </div>
        <span className="tn-tag l" style={{ opacity: percent >= 18 ? 1 : 0 }}>
          {thenLabel}
        </span>
        <span className="tn-tag r" style={{ opacity: percent <= 82 ? 1 : 0 }}>
          {nowLabel}
        </span>
        <div className="tn-track" style={{ transform: `translate3d(${percent.toFixed(2)}%,0,0)` }}>
          <button
            type="button"
            role="slider"
            className="tn-handle ambros-compare-knob"
            aria-label={`Compare ${thenLabel} and ${nowLabel}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={roundedPercent}
            aria-valuetext={`${roundedPercent}% ${thenLabel}, ${100 - roundedPercent}% ${nowLabel}`}
            onKeyDown={handleKeyDown}
            onPointerDown={(e) => {
              e.stopPropagation();
              handlePointerDown(e);
            }}
          >
            <span className="tn-knob">
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 5 2 10l5 5M13 5l5 5-5 5" />
              </svg>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
