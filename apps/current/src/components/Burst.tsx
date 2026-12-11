import type { CSSProperties } from "react";

/**
 * A one-shot celebration: a ring pulse and eight sparks flying out from the parent's center.
 * Pure CSS (transform and opacity only); it rests invisible, so reduced motion shows nothing.
 * Remount it (change its `key`) to play it again. `delay` is in ms.
 */
export function Burst({ delay = 0, className = "" }: { delay?: number; className?: string }) {
  return (
    <span
      className={`burst${className ? ` ${className}` : ""}`}
      aria-hidden="true"
      data-testid="burst"
      style={delay ? ({ "--burst-delay": `${delay}ms` } as CSSProperties) : undefined}
    >
      <i className="ring" />
      {Array.from({ length: 8 }, (_, i) => (
        <i key={i} className="spark" />
      ))}
    </span>
  );
}
