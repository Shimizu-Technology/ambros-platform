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

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Multi-touch protection (emil-design-eng): ignore extra pointers during drag
    if (activePointerId.current !== null) return;
    activePointerId.current = event.pointerId;
    startX.current = event.clientX;
    hasMoved.current = false;
    setIsDragging(true);
    setIsSnapping(false);

    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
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
      setIsSnapping(true);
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
        className="h-full w-full object-cover object-[30%_50%] pointer-events-none select-none"
      />
    ) : (
      <ArchivalWarehousePlate />
    );

  const renderNowPlate = () =>
    nowMedia?.url ? (
      <img
        src={nowMedia.url}
        alt={nowMedia.alt_text}
        className="h-full w-full object-cover object-[60%_40%] pointer-events-none select-none"
      />
    ) : (
      <HarmonHqPlate />
    );

  // Reduced-motion fallback: static side-by-side comparison (no drag animation required)
  if (prefersReduced) {
    return (
      <div className="mt-9 sm:mt-14" data-compare-mode="side-by-side">
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
          role="group"
          aria-label={`Side-by-side comparison of ${thenLabel} and ${nowLabel}`}
        >
          <figure className="relative m-0 aspect-[16/10] overflow-hidden border border-white/15 bg-[#1c1c1c]">
            {renderThenPlate()}
            <figcaption className="ambros-display absolute bottom-3 left-3 rounded-[2px] bg-[#121212]/90 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-white">
              {thenLabel}
            </figcaption>
          </figure>
          <figure className="relative m-0 aspect-[16/10] overflow-hidden border border-white/15 bg-[#1c1c1c]">
            {renderNowPlate()}
            <figcaption
              className="ambros-display absolute bottom-3 left-3 rounded-[2px] px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-white"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              {nowLabel}
            </figcaption>
          </figure>
        </div>
        <p className="mt-3 text-sm text-[#b9b6b0]">
          Side-by-side archival comparison ({thenLabel} vs. {nowLabel}) shown for reduced motion.
        </p>
      </div>
    );
  }

  const roundedPercent = Math.round(percent);

  return (
    <div className="mt-9 sm:mt-14" data-compare-mode="interactive">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className={`ambros-compare relative aspect-[4/3.1] sm:aspect-[2/1] w-full overflow-hidden border border-white/15 bg-[#1c1c1c] select-none touch-pan-y cursor-ew-resize ${
          isDragging ? "is-dragging" : ""
        }`}
        aria-label={`Compare ${thenLabel} with ${nowLabel}`}
      >
        {/* Base layer: Harmon HQ Today */}
        <div className="absolute inset-0">{renderNowPlate()}</div>

        {/* Clipped overlay: 1960s Warehouse */}
        <div
          className="absolute inset-0"
          style={{
            clipPath: `inset(0 ${100 - percent}% 0 0)`,
            transition: isSnapping ? "clip-path 300ms var(--motion-ease)" : "none",
          }}
        >
          {renderThenPlate()}
        </div>

        {/* Labels */}
        <span className="ambros-display pointer-events-none absolute bottom-3 left-3 sm:bottom-4 sm:left-4 rounded-[2px] bg-[#121212]/85 px-3 py-1.5 text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-white">
          {thenLabel}
        </span>
        <span
          className="ambros-display pointer-events-none absolute bottom-3 right-3 sm:bottom-4 sm:right-4 rounded-[2px] px-3 py-1.5 text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-white"
          style={{ backgroundColor: "var(--ambros-crimson)" }}
        >
          {nowLabel}
        </span>

        {/* Divider line + accessible keyboard slider knob (composite-only transform) */}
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
            onPointerDown={(event) => {
              // Allow pointer drag initiated directly on the knob
              event.stopPropagation();
              handlePointerDown(event as unknown as PointerEvent<HTMLDivElement>);
            }}
            className="ambros-compare-knob pointer-events-auto absolute top-1/2 -left-[26px] -mt-[26px] flex h-[52px] w-[52px] items-center justify-center rounded-full border-0 bg-white text-[#121212] shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e22526]"
          >
            <ChevronLeft className="h-4 w-4 -mr-1" aria-hidden="true" />
            <ChevronRight className="h-4 w-4 -ml-1" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-[#b9b6b0]">
        <span>
          Drag the divider to compare {thenLabel} against {nowLabel}.
        </span>
        <span className="hidden sm:inline text-[#9b9891]">Arrow keys work too.</span>
      </div>
    </div>
  );
}
