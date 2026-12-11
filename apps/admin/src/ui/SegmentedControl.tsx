import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "./cx";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Screen-reader name when the visible label needs context ("Brands: View"). */
  ariaLabel?: string;
  disabled?: boolean;
  /** Shown as visible text under the control while this option is disabled. */
  disabledReason?: string;
  /** Leave the option out entirely (the other way to handle an option that can't be used). */
  hidden?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  /** Names the group for screen readers ("Where can they work?"). */
  label: string;
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  /** Test hook and stable id prefix. */
  name?: string;
  /** Ids of the help, warning or error text that describes this question (aria-describedby). */
  describedBy?: string;
  /** The answer has an error: marked aria-invalid for screen readers. */
  invalid?: boolean;
}

/**
 * Equal-height 44px segments sized to their labels. Labels never clip, shrink or scroll: when the
 * space is too narrow for every label in full, the control becomes a native select instead.
 * Arrow keys move the selection (radiogroup); disabled options explain why in visible text.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  className,
  name,
  describedBy,
  invalid = false,
}: SegmentedControlProps<T>) {
  const autoId = useId();
  const groupId = name ?? autoId;
  const visible = options.filter((option) => !option.hidden);
  // Re-measure when any label changes, not only when the count does.
  const labelsKey = visible.map((option) => option.label).join("\u0000");
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef(new Map<T, HTMLButtonElement>());
  const [collapsed, setCollapsed] = useState(false);

  // Compare the full-label width with the space the parent gives us (not our own width, which
  // follows our content and would never grow back after collapsing).
  const measure = useCallback(() => {
    const wrapper = wrapperRef.current;
    const natural = measureRef.current;
    const parent = wrapper?.parentElement;
    if (!wrapper || !natural || !parent) return;
    const style = window.getComputedStyle(parent);
    const available =
      parent.clientWidth -
      parseFloat(style.paddingLeft || "0") -
      parseFloat(style.paddingRight || "0");
    const needed = natural.getBoundingClientRect().width;
    if (available <= 0 || needed <= 0) return; // no layout (jsdom, hidden): keep segments
    setCollapsed(needed > available + 0.5);
  }, []);

  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const parent = wrapperRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(parent);
    return () => observer.disconnect();
  }, [measure, labelsKey]);

  const enabled = visible.filter((option) => !option.disabled && !disabled);
  const reasons = visible.filter((option) => option.disabled && option.disabledReason);

  function select(next: SegmentOption<T> | undefined) {
    if (!next) return;
    onChange(next.value);
    buttonRefs.current.get(next.value)?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (enabled.length === 0) return;
    const found = enabled.findIndex((option) => option.value === value);
    // The selected value may be disabled or hidden: step from the first usable option.
    const index = found >= 0 ? found : 0;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      select(enabled[(index + 1) % enabled.length]);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      select(enabled[(index - 1 + enabled.length) % enabled.length]);
    } else if (event.key === "Home") {
      event.preventDefault();
      select(enabled[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      select(enabled[enabled.length - 1]);
    }
  }

  // The selected option takes the tab stop; if it can't, the first usable one does.
  const tabStop = enabled.some((option) => option.value === value) ? value : enabled[0]?.value;

  const segmentClass =
    "inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-4 text-[15px] font-semibold leading-tight";

  return (
    <div ref={wrapperRef} className={cx("relative min-w-0 max-w-full", className)}>
      {/* Invisible copy at full label width: the size we need to show every label in full. */}
      {/* A zero-size clip keeps it from ever widening the page. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 h-0 w-0 overflow-hidden"
      >
        <div ref={measureRef} className="invisible flex w-max gap-1 border p-1">
          {visible.map((option) => (
            <span key={option.value} className={segmentClass}>
              {option.label}
            </span>
          ))}
        </div>
      </div>

      {collapsed ? (
        <select
          aria-label={label}
          aria-describedby={describedBy || undefined}
          aria-invalid={invalid || undefined}
          value={value}
          disabled={disabled}
          data-segmented-select={groupId}
          onChange={(event) => onChange(event.target.value as T)}
          className="min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base text-neutral-950 disabled:bg-neutral-100"
        >
          {/* Nothing chosen yet: say so, rather than showing the first option as if it were. */}
          {!visible.some((option) => option.value === value) && (
            <option value="" disabled>
              Choose…
            </option>
          )}
          {visible.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.disabled && option.disabledReason
                ? `${option.label} (${option.disabledReason})`
                : option.label}
            </option>
          ))}
        </select>
      ) : (
        <div
          role="radiogroup"
          aria-label={label}
          aria-describedby={describedBy || undefined}
          aria-invalid={invalid || undefined}
          aria-disabled={disabled || undefined}
          data-segmented={groupId}
          onKeyDown={onKeyDown}
          className="inline-flex max-w-full gap-1 rounded-lg border border-neutral-300 bg-neutral-100 p-1"
        >
          {visible.map((option) => {
            const checked = option.value === value;
            const optionDisabled = disabled || Boolean(option.disabled);
            return (
              <button
                key={option.value}
                ref={(node) => {
                  if (node) buttonRefs.current.set(option.value, node);
                  else buttonRefs.current.delete(option.value);
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={option.ariaLabel}
                disabled={optionDisabled}
                tabIndex={option.value === tabStop ? 0 : -1}
                data-segment={option.value}
                onClick={() => onChange(option.value)}
                className={cx(
                  segmentClass,
                  "transition-colors duration-150 motion-reduce:transition-none",
                  checked
                    ? "bg-ink text-white shadow-sm"
                    : "text-neutral-800 hover:bg-white disabled:hover:bg-transparent",
                  "disabled:cursor-not-allowed disabled:text-neutral-400",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}

      {reasons.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-sm text-neutral-600" data-testid="segment-reasons">
          {reasons.map((option) => (
            <li key={option.value}>
              {option.label}: {option.disabledReason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
