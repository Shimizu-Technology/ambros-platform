import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { BUTTON_VARIANT, buttonClasses, type ButtonSize, type ButtonVariant } from "./buttonStyles";
import { cx } from "./cx";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** An icon element (lucide) shown before the label. */
  icon?: ReactNode;
  /** Shows a spinner, disables the button and swaps the label (for example "Saving…"). */
  loading?: boolean;
  loadingLabel?: string;
  fullWidthOnMobile?: boolean;
  /**
   * Why the button is disabled, shown as visible text under it (never only a tooltip, which touch
   * users never see). Only rendered while `disabled` is true.
   */
  disabledReason?: string;
}

/**
 * The admin's one button. Labels never wrap and the button never shrinks, so "New role" stays on
 * one line at every width; every size is at least 44px tall.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    icon,
    loading = false,
    loadingLabel,
    fullWidthOnMobile = false,
    disabledReason,
    disabled,
    className,
    type = "button",
    children,
    ...rest
  },
  ref,
) {
  const reasonId = useId();
  const isDisabled = Boolean(disabled || loading);
  const showReason = Boolean(disabled && disabledReason);
  const describedBy =
    [rest["aria-describedby"], showReason ? reasonId : null].filter(Boolean).join(" ") || undefined;

  const button = (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      {...rest}
      aria-describedby={describedBy}
      className={buttonClasses({ variant, size, fullWidthOnMobile, className })}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        icon
      )}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );

  if (!showReason) return button;
  return (
    <span className={cx("inline-flex flex-col items-start gap-1", fullWidthOnMobile && "w-full")}>
      {button}
      <span id={reasonId} className="text-sm text-neutral-600" data-testid="disabled-reason">
        {disabledReason}
      </span>
    </span>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Required: what the button does, read by screen readers ("Close", "Remove Island manager"). */
  label: string;
  icon: ReactNode;
  variant?: Exclude<ButtonVariant, "primary">;
}

/** A 44×44 icon-only button with a required accessible label. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "quiet", className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      {...rest}
      className={cx(
        "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg",
        "transition-colors duration-150 motion-reduce:transition-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        BUTTON_VARIANT[variant],
        className,
      )}
    >
      {icon}
    </button>
  );
});
