import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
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

export function ThenNowSplit({
  thenLabel,
  nowLabel,
  thenMedia,
  nowMedia,
  reducedMotionOverride,
  className = "mt-7 lg:mt-0",
}: ThenNowSplitProps) {
  const [percent, setPercent] = useState<number>(50);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isSnapping, setIsSnapping] = useState<boolean>(false);
  const [prefersReduced, setPrefersReduced] = useState<boolean>(
    () => reducedMotionOverride ?? detectReducedMotion(),
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const startX = useRef<number>(0);
  const hasMoved = useRef<boolean>(false);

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

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (activePointerId.current !== null) return;
    activePointerId.current = event.pointerId;
    startX.current = event.clientX;
    hasMoved.current = false;
    setIsDragging(true);
    setIsSnapping(false);

    const captureTarget = containerRef.current;
    if (captureTarget && typeof captureTarget.setPointerCapture === "function") {
      try {
        captureTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure in synthetic environments
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    if (!hasMoved.current && Math.abs(event.clientX - startX.current) < 4) return;
    hasMoved.current = true;
    setPercent(computePercentFromClientX(event.clientX));
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
    setIsDragging(false);

    if (!hasMoved.current) {
      setIsSnapping(!prefersReduced);
      setPercent(computePercentFromClientX(event.clientX));
    }
  };

  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    activePointerId.current = null;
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
    setIsSnapping(false);
    setPercent(nextValue);
  };

  const renderThenPlate = () =>
    thenMedia?.url ? (
      <img
        src={thenMedia.url}
        alt={thenMedia.alt_text}
        className="h-full w-full object-cover object-center pointer-events-none select-none"
      />
    ) : (
      <ArchivalWarehousePlate />
    );

  const renderNowPlate = () =>
    nowMedia?.url ? (
      <img
        src={nowMedia.url}
        alt={nowMedia.alt_text}
        className="h-full w-full object-cover object-center pointer-events-none select-none"
      />
    ) : (
      <HarmonHqPlate />
    );

  // Reduced-motion fallback: static side-by-side archival comparison
  if (prefersReduced) {
    return (
      <div className={className} data-compare-mode="side-by-side">
        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          role="group"
          aria-label={`Side-by-side comparison of ${thenLabel} and ${nowLabel}`}
        >
          <figure className="relative m-0 aspect-[4/3] overflow-hidden border border-white/15 bg-[#1c1c1c]">
            {renderThenPlate()}
            <figcaption className="ambros-display absolute top-2.5 left-2.5 rounded-[2px] bg-[#121212]/90 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-white">
              {thenLabel}
            </figcaption>
          </figure>
          <figure className="relative m-0 aspect-[4/3] overflow-hidden border border-white/15 bg-[#1c1c1c]">
            {renderNowPlate()}
            <figcaption
              className="ambros-display absolute top-2.5 right-2.5 rounded-[2px] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-white"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              {nowLabel}
            </figcaption>
          </figure>
        </div>
        <p className="mt-2.5 text-[13px] text-[#9b9891]">
          Ypao Road, Tamuning, 1960s · Harmon Industrial Park, today.
        </p>
      </div>
    );
  }

  const roundedPercent = Math.round(percent);
  const showThenLabel = percent >= 22;
  const showNowLabel = percent <= 78;

  return (
    <div className={className} data-compare-mode="interactive">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className={`ambros-compare relative aspect-[4/3] w-full overflow-hidden border border-white/15 bg-[#1c1c1c] select-none touch-pan-y cursor-ew-resize ${
          isDragging ? "is-dragging" : ""
        }`}
        aria-label={`Compare ${thenLabel} with ${nowLabel}`}
      >
        {/* Base layer: Harmon HQ Exterior Today (4:3 matches 2000x1496 native) */}
        <div className="absolute inset-0">{renderNowPlate()}</div>

        {/* Clipped overlay: 1960s Archival Exterior (4:3 matches 1640x1230 cropped native) */}
        <div
          className="absolute inset-0"
          style={{
            clipPath: `inset(0 ${100 - percent}% 0 0)`,
            transition: isSnapping ? "clip-path 300ms var(--motion-ease)" : "none",
          }}
        >
          {renderThenPlate()}
        </div>

        {/* Top subtle scrim keeps top-corner labels crisp without obscuring bottom HÅFA ADAI! facade */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/55 to-transparent"
        />

        {/* Non-overlapping top-corner pills with edge-fade */}
        <div className="pointer-events-none absolute inset-x-2.5 top-2.5 sm:inset-x-3.5 sm:top-3.5 flex items-center justify-between gap-2">
          <span
            className="ambros-display max-w-[calc(50%-24px)] truncate rounded-[2px] bg-[#121212]/90 px-2.5 py-1 text-[11px] sm:text-[12px] font-semibold uppercase tracking-[0.14em] text-white transition-opacity duration-150"
            style={{ opacity: showThenLabel ? 1 : 0 }}
          >
            {thenLabel}
          </span>
          <span
            className="ambros-display max-w-[calc(50%-24px)] truncate rounded-[2px] px-2.5 py-1 text-[11px] sm:text-[12px] font-semibold uppercase tracking-[0.14em] text-white transition-opacity duration-150"
            style={{
              backgroundColor: "var(--ambros-crimson)",
              opacity: showNowLabel ? 1 : 0,
            }}
          >
            {nowLabel}
          </span>
        </div>

        {/* Divider line + 44px accessible keyboard slider knob (composite-only transform) */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            transform: `translateX(${percent}%)`,
            transition: isSnapping ? "transform 300ms var(--motion-ease)" : "none",
          }}
        >
          <span className="absolute inset-y-0 -left-px w-0.5 bg-white" aria-hidden="true" />
          <button
            type="button"
            role="slider"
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
            className="ambros-compare-knob pointer-events-auto absolute top-1/2 -left-[22px] -mt-[22px] flex h-11 w-11 items-center justify-center rounded-full border-0 bg-white text-[#121212] shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e22526]"
          >
            <ChevronLeft className="h-4 w-4 -mr-1" aria-hidden="true" />
            <ChevronRight className="h-4 w-4 -ml-1" aria-hidden="true" />
          </button>
        </div>
      </div>

      <p className="mt-2.5 m-0 text-[13px] leading-[1.45] text-[#9b9891]">
        Ypao Road, Tamuning, 1960s · Harmon Industrial Park, today. Drag to compare.
      </p>
    </div>
  );
}
