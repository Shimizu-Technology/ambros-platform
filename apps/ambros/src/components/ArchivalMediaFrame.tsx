import { AMBROS_PALETTE } from "@ambros/ui-tokens";

export type MediaPresentation = "photo" | "print" | "mark_light" | "mark_dark";

export interface MediaFramingHint {
  presentation: MediaPresentation;
  focalPoint?: string;
  maxWidthPx?: number;
  caption?: string;
}

/**
 * Infers dignified presentation framing from a media asset's object_key/url so portraits,
 * certificates, and transparent logos are NEVER stretched full-bleed or placed dark-on-dark.
 */
export function inferMediaFraming(objectKeyOrUrl: string | null | undefined): MediaFramingHint {
  const key = (objectKeyOrUrl ?? "").toLowerCase();

  if (key.includes("ambrosio-founder")) {
    return {
      presentation: "print",
      maxWidthPx: 220,
      caption: "Ambrosio Torres Shimizu (1909–1988), Co-Founder",
    };
  }
  if (key.includes("busch-shimizu")) {
    return {
      presentation: "print",
      maxWidthPx: 300,
      caption: "Joe, Paul, Ambrosio, August Busch III, and Frank Shimizu, 1986",
    };
  }
  if (key.includes("gcoc-cert")) {
    return {
      presentation: "print",
      maxWidthPx: 260,
      caption: "Guam Chamber of Commerce Business Hall of Fame · 1998",
    };
  }
  if (key.includes("irecycle")) {
    return {
      presentation: "mark_light",
      maxWidthPx: 163,
    };
  }
  if (
    key.includes("marpac-logo") ||
    key.includes("shimbros-logo") ||
    key.includes("sopac-logo") ||
    key.includes("ambros-logo") ||
    key.includes("shimbros-audio")
  ) {
    return {
      presentation: "mark_light",
      maxWidthPx: 200,
    };
  }
  if (key.includes("award-2010") || key.includes("award-2011")) {
    return {
      presentation: "mark_dark",
      maxWidthPx: 240,
    };
  }
  if (key.includes("award-1984") || key.includes("award-2007")) {
    return {
      presentation: "mark_light",
      maxWidthPx: 240,
    };
  }
  if (key.includes("ambros-front")) {
    return {
      presentation: "photo",
      focalPoint: "68% 48%",
    };
  }
  if (key.includes("ambros-warehouse-bw")) {
    return {
      presentation: "photo",
      focalPoint: "30% 50%",
    };
  }

  return {
    presentation: "photo",
    focalPoint: "50% 45%",
  };
}

export interface ArchivalMediaFrameProps {
  url: string;
  alt: string;
  objectKey?: string;
  presentation?: MediaPresentation;
  focalPoint?: string;
  maxWidthPx?: number;
  caption?: string;
  aspectClassName?: string;
  imgTestId?: string;
}

/**
 * Shared media presentation container enforcing museum-grade archival framing:
 * - `photo`: crisp full-bleed landscape photograph with explicit focal point
 * - `print`: archival stone mat (#ECEAE4) + crisp 6px white border + soft museum shadow
 * - `mark_light`: centered logo/crest on #ECEAE4 light stone, capped at native pixel width
 * - `mark_dark`: centered light-ink mark on #1A1A1A obsidian, capped at native pixel width
 */
export function ArchivalMediaFrame({
  url,
  alt,
  objectKey,
  presentation,
  focalPoint,
  maxWidthPx,
  caption,
  aspectClassName = "aspect-[16/10]",
  imgTestId,
}: ArchivalMediaFrameProps) {
  const inferred = inferMediaFraming(objectKey ?? url);
  const mode = presentation ?? inferred.presentation;
  const resolvedFocal = focalPoint ?? inferred.focalPoint ?? "50% 50%";
  const resolvedMaxWidth = maxWidthPx ?? inferred.maxWidthPx;
  const resolvedCaption = caption ?? inferred.caption;

  if (mode === "photo") {
    return (
      <div className={`relative w-full overflow-hidden bg-[#181817] ${aspectClassName}`}>
        <img
          src={url}
          alt={alt}
          data-testid={imgTestId}
          className="h-full w-full object-cover"
          style={{ objectPosition: resolvedFocal }}
          loading="lazy"
        />
      </div>
    );
  }

  if (mode === "print") {
    return (
      <figure
        data-media-presentation="print"
        className={`m-0 flex w-full flex-col items-center justify-center bg-[#eceae4] p-5 sm:p-7 ${aspectClassName}`}
      >
        <div
          className="overflow-hidden border-[6px] border-white bg-white shadow-[0_1px_2px_rgba(0,0,0,0.16),0_10px_24px_-12px_rgba(0,0,0,0.28)]"
          style={resolvedMaxWidth ? { maxWidth: `${resolvedMaxWidth}px` } : undefined}
        >
          <img
            src={url}
            alt={alt}
            data-testid={imgTestId}
            className="block max-h-[210px] w-auto max-w-full object-contain"
            loading="lazy"
          />
        </div>
        {resolvedCaption ? (
          <figcaption className="mt-3 text-center text-[12.5px] leading-[1.35] text-[#5f5c57]">
            {resolvedCaption}
          </figcaption>
        ) : null}
      </figure>
    );
  }

  const isDark = mode === "mark_dark";

  return (
    <div
      data-media-presentation={mode}
      className={`flex w-full items-center justify-center p-6 sm:p-8 ${
        isDark ? "bg-[#1a1a1a]" : "bg-[#eceae4]"
      } ${aspectClassName}`}
    >
      <img
        src={url}
        alt={alt}
        data-testid={imgTestId}
        className="max-h-[112px] w-auto max-w-full object-contain"
        style={resolvedMaxWidth ? { maxWidth: `${resolvedMaxWidth}px` } : undefined}
        loading="lazy"
      />
    </div>
  );
}

/**
 * Editorial typographic metric plate for community initiatives or open events without photography.
 * Eliminates blank voids and mismatched certificates/awards.
 */
export function ImpactPlate({
  metric,
  label,
  eyebrow,
  aspectClassName = "aspect-[16/10]",
}: {
  metric: string;
  label: string;
  eyebrow?: string;
  aspectClassName?: string;
}) {
  return (
    <div
      data-testid="impact-plate"
      className={`relative flex w-full flex-col justify-between overflow-hidden bg-[#121212] p-6 text-white ${aspectClassName}`}
    >
      {/* Crisp top architectural crimson accent rule */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ backgroundColor: AMBROS_PALETTE.crimson }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.5) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />
      <p className="ambros-display relative m-0 text-[11.5px] font-semibold uppercase tracking-[0.16em] text-[#b9b6b0]">
        {eyebrow ?? "Ambros Inc. · Oceania"}
      </p>
      <div className="relative">
        <p className="ambros-display m-0 text-[clamp(2.35rem,6vw,3.3rem)] font-bold uppercase leading-[0.92] tracking-[-0.01em] tabular-nums text-white">
          {metric}
        </p>
        <p className="m-0 mt-2 max-w-[30ch] text-[12.5px] font-medium uppercase tracking-[0.1em] text-[#d8d5cf] ambros-display">
          {label}
        </p>
      </div>
    </div>
  );
}

/**
 * Typographic recognition plaque with custom vector laurel — replaces cropped low-res award PNGs.
 */
export function AwardPlaque({
  year,
  organization,
  title,
  compact = false,
}: {
  year: string;
  organization: string;
  title: string;
  compact?: boolean;
}) {
  return (
    <div
      data-testid="award-plaque"
      className={`flex flex-col items-center justify-center bg-[#eceae4] text-center ${
        compact ? "h-full min-h-[210px] p-6" : "rounded-[2px] border border-[#e4e2dd] p-6"
      }`}
    >
      <div className="flex items-center gap-3 text-[#121212]">
        {/* Left vector laurel branch */}
        <svg viewBox="0 0 24 44" className="h-9 w-5 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M17 40C9 33 6 24 9 12C11 6 14 4 17 2"
            stroke="#5F5C57"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <ellipse cx="7" cy="29" rx="3.5" ry="1.8" transform="rotate(-35 7 29)" fill="#E22526" />
          <ellipse cx="6" cy="21" rx="3.5" ry="1.8" transform="rotate(-15 6 21)" fill="#E22526" />
          <ellipse cx="8" cy="13" rx="3.5" ry="1.8" transform="rotate(15 8 13)" fill="#E22526" />
          <ellipse cx="14" cy="34" rx="3" ry="1.5" transform="rotate(20 14 34)" fill="#121212" />
          <ellipse cx="13" cy="25" rx="3" ry="1.5" transform="rotate(25 13 25)" fill="#121212" />
          <ellipse cx="14" cy="16" rx="3" ry="1.5" transform="rotate(35 14 16)" fill="#121212" />
        </svg>

        <span className="ambros-display text-[2.25rem] font-bold leading-none tabular-nums tracking-[-0.01em] text-[#121212]">
          {year}
        </span>

        {/* Right mirrored vector laurel branch */}
        <svg
          viewBox="0 0 24 44"
          className="h-9 w-5 shrink-0 -scale-x-100"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M17 40C9 33 6 24 9 12C11 6 14 4 17 2"
            stroke="#5F5C57"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <ellipse cx="7" cy="29" rx="3.5" ry="1.8" transform="rotate(-35 7 29)" fill="#E22526" />
          <ellipse cx="6" cy="21" rx="3.5" ry="1.8" transform="rotate(-15 6 21)" fill="#E22526" />
          <ellipse cx="8" cy="13" rx="3.5" ry="1.8" transform="rotate(15 8 13)" fill="#E22526" />
          <ellipse cx="14" cy="34" rx="3" ry="1.5" transform="rotate(20 14 34)" fill="#121212" />
          <ellipse cx="13" cy="25" rx="3" ry="1.5" transform="rotate(25 13 25)" fill="#121212" />
          <ellipse cx="14" cy="16" rx="3" ry="1.5" transform="rotate(35 14 16)" fill="#121212" />
        </svg>
      </div>

      <p className="ambros-display m-0 mt-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
        {organization}
      </p>
      <p className="ambros-display m-0 mt-1.5 max-w-[24ch] text-[1.15rem] font-bold uppercase leading-[1.1] text-[#121212]">
        &ldquo;{title}&rdquo;
      </p>
    </div>
  );
}
