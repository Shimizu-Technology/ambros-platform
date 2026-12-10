import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";
export type ButtonSize = "md" | "lg";

export const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "border border-transparent bg-brand text-white hover:bg-brand-strong",
  secondary: "border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-50",
  danger: "border border-transparent bg-red-700 text-white hover:bg-red-800",
  quiet: "border border-transparent bg-transparent text-neutral-800 hover:bg-neutral-100",
};

// One size scale, never below 44px. `lg` is for the main action of a page or form on phones.
const SIZE: Record<ButtonSize, string> = {
  md: "min-h-11 px-4",
  lg: "min-h-13 px-5",
};

/** Shared look for anything that acts like a button (exported for links styled as buttons). */
export function buttonClasses({
  variant = "secondary",
  size = "md",
  fullWidthOnMobile = false,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidthOnMobile?: boolean;
  className?: string;
} = {}): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[15px] font-semibold leading-tight",
    "transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
    "disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
    BUTTON_VARIANT[variant],
    SIZE[size],
    fullWidthOnMobile && "w-full sm:w-auto",
    className,
  );
}
