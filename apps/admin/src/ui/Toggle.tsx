import { cx } from "./cx";

export interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Accessible name, when no visible label is referenced with `labelledBy`. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  /** The state written next to the switch, so nobody has to read the knob position. */
  onText?: string;
  offText?: string;
  className?: string;
}

/** A switch with a 44px target and its state written next to it ("On" / "Off"). */
export function Toggle({
  checked,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled = false,
  onText = "On",
  offText = "Off",
  className,
}: ToggleProps) {
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-3", className)}>
      <span
        aria-hidden="true"
        className={cx(
          "min-w-[2.5rem] text-right text-sm font-semibold",
          checked ? "text-emerald-800" : "text-neutral-600",
        )}
      >
        {checked ? onText : offText}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative inline-flex h-11 w-16 shrink-0 items-center rounded-full border-2",
          "transition-colors duration-150 motion-reduce:transition-none",
          "disabled:cursor-not-allowed disabled:opacity-50",
          checked ? "border-emerald-700 bg-emerald-700" : "border-neutral-300 bg-neutral-200",
        )}
      >
        <span
          aria-hidden="true"
          className={cx(
            "inline-block h-8 w-8 rounded-full bg-white shadow",
            "transition-transform duration-150 ease-out motion-reduce:transition-none",
            checked ? "translate-x-6" : "translate-x-0.5",
          )}
        />
      </button>
    </span>
  );
}
