import { useState } from "react";
import { ImageOff } from "lucide-react";
import { cx } from "./cx";

export interface ListThumbProps {
  /** The photo's small size (the picker's thumbnail), else its full URL. */
  src: string | null | undefined;
  /** "contain" for logos, so nothing is cropped; "cover" for photos. */
  fit?: "cover" | "contain";
  /** Read aloud in place of the placeholder; null when a visible badge on the row already says it. */
  emptyLabel?: string | null;
  /** "eager" where the page is printed (a lazy picture below the fold can print blank). */
  loading?: "lazy" | "eager";
  "data-testid"?: string;
}

/**
 * The small picture at the start of a list row: the record's photo, or a quiet "no photo"
 * placeholder when it has none or the file can't be loaded. Decorative when a photo shows (the
 * row title names the record); the placeholder says what's missing.
 */
export function ListThumb({
  src,
  fit = "cover",
  emptyLabel = "No photo yet",
  loading = "lazy",
  ...rest
}: ListThumbProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const shown = src && src !== failedSrc ? src : null;
  return (
    <span
      data-testid={rest["data-testid"] ?? "list-thumb"}
      data-empty={shown ? undefined : "true"}
      className={cx(
        "flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-[#f2ece2]",
        shown && fit === "contain" && "bg-white p-1",
      )}
    >
      {shown ? (
        <img
          src={shown}
          alt=""
          loading={loading}
          onError={() => setFailedSrc(shown)}
          className={cx("h-full w-full", fit === "contain" ? "object-contain" : "object-cover")}
        />
      ) : (
        <>
          <ImageOff className="h-5 w-5 text-neutral-400" aria-hidden="true" />
          {emptyLabel ? <span className="sr-only">{emptyLabel}</span> : null}
        </>
      )}
    </span>
  );
}
