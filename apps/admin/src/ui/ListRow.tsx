import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "./cx";

export interface ListRowProps {
  title: ReactNode;
  /** Badges right after the title. */
  badges?: ReactNode;
  /** Up to two quiet lines under the title (no slugs or IDs). */
  meta?: ReactNode;
  /**
   * The control or buttons on the right. They never shrink; when the row is too narrow they drop
   * under the title instead of squeezing it (container query).
   */
  actions?: ReactNode;
  /** Makes the whole row one button that opens the item. */
  onOpen?: () => void;
  openLabel?: string;
  /** Content shown under the row, such as an editor opened from it (UI-07). */
  children?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/** One list item: title and meta on the left, actions on the right. */
export function ListRow({
  title,
  badges,
  meta,
  actions,
  onOpen,
  openLabel,
  children,
  className,
  ...rest
}: ListRowProps) {
  const text = (
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[15px] font-semibold text-neutral-950">{title}</span>
        {badges}
      </div>
      {meta && <div className="space-y-1 text-sm text-neutral-600">{meta}</div>}
    </div>
  );

  if (onOpen) {
    return (
      <li className={className} data-testid={rest["data-testid"]}>
        <button
          type="button"
          onClick={onOpen}
          aria-label={openLabel}
          className="flex min-h-16 w-full items-center gap-4 px-4 py-3 text-left transition-colors duration-150 hover:bg-neutral-50 motion-reduce:transition-none"
        >
          {text}
          <ChevronRight className="h-5 w-5 shrink-0 text-neutral-500" aria-hidden="true" />
        </button>
        {children}
      </li>
    );
  }

  return (
    <li className={cx("@container", className)} data-testid={rest["data-testid"]}>
      <div className="flex flex-col gap-3 px-4 py-3 @lg:flex-row @lg:items-center @lg:justify-between">
        {text}
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </li>
  );
}
