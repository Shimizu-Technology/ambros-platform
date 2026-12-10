import type { KeyboardEvent, MouseEvent } from "react";
import { focalPointFrom, parseFocalPoint } from "../lib/mediaAnswers";
import { cx } from "../ui/cx";

export interface FocalPointAreaProps {
  image: string;
  alt: string;
  /** "50% 40%", or null for the middle. */
  value: string | null;
  /** Staff who manage the library click (or use the arrow keys) to move it; others only see it. */
  editable: boolean;
  onChange?: (value: string) => void;
  /** Show the dot when read only too (the picker does; the Photos detail shows it only to editors). */
  showReadOnlyDot?: boolean;
  className?: string;
  imageClassName?: string;
  testId?: string;
}

/**
 * A photo with its focus point: the part pages that crop it keep in view. A click sets it and the
 * arrow keys nudge it 5% at a time. Shared by the Photos detail panel and the PhotoPicker; the
 * caller saves it (it belongs to the photo, so it changes everywhere the photo is used).
 */
export function FocalPointArea({
  image,
  alt,
  value,
  editable,
  onChange,
  showReadOnlyDot = false,
  className,
  imageClassName = "block h-auto w-full",
  testId = "focal-area",
}: FocalPointAreaProps) {
  const [fx, fy] = parseFocalPoint(value);

  function place(event: MouseEvent<HTMLDivElement>) {
    if (!editable) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    onChange?.(
      focalPointFrom(event.clientX - box.left, event.clientY - box.top, box.width, box.height),
    );
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    if (!editable) return;
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-5, 0],
      ArrowRight: [5, 0],
      ArrowUp: [0, -5],
      ArrowDown: [0, 5],
    };
    const move = step[event.key];
    if (!move) return;
    event.preventDefault();
    const clamp = (n: number) => Math.min(100, Math.max(0, n));
    onChange?.(`${clamp(fx + move[0])}% ${clamp(fy + move[1])}%`);
  }

  const showDot = editable || showReadOnlyDot;
  return (
    <div
      role={editable ? "slider" : undefined}
      tabIndex={editable ? 0 : undefined}
      aria-label={editable ? "Focus point" : undefined}
      aria-valuetext={editable ? `${fx}% across, ${fy}% down` : undefined}
      aria-valuenow={editable ? fx : undefined}
      aria-valuemin={editable ? 0 : undefined}
      aria-valuemax={editable ? 100 : undefined}
      data-testid={testId}
      onClick={place}
      onKeyDown={nudge}
      className={cx(
        "relative overflow-hidden rounded-sm bg-neutral-100",
        editable && "cursor-crosshair outline-offset-2",
        className,
      )}
    >
      <img src={image} alt={alt} className={imageClassName} />
      {showDot && (
        <span
          aria-hidden="true"
          data-testid={`${testId}-dot`}
          className="pointer-events-none absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-white bg-brand shadow"
          style={{ left: `${fx}%`, top: `${fy}%` }}
        />
      )}
    </div>
  );
}
