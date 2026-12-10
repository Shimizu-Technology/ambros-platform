import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

export interface ChoiceTileProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Marks the tile as the current choice (announced as pressed). */
  selected?: boolean;
}

/**
 * A card-shaped button for choosing one thing from a grid (a photo in the PhotoPicker): full
 * width of its cell, at least 44px tall, with a visible focus ring and a dark border when chosen.
 */
export const ChoiceTile = forwardRef<HTMLButtonElement, ChoiceTileProps>(function ChoiceTile(
  { selected = false, className, type = "button", children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={selected}
      {...rest}
      className={cx(
        "flex min-h-11 w-full flex-col overflow-hidden rounded-lg border-2 bg-white text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none",
        selected ? "border-neutral-950" : "border-neutral-200 hover:border-neutral-500",
        className,
      )}
    >
      {children}
    </button>
  );
});
