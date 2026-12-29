import { Fragment, type ReactNode } from "react";

/**
 * Keeps "12-pack" and "12-packs" on one line. A narrow phone would otherwise break after "12-".
 * Text is unchanged, so search, copy and screen readers still read a plain hyphen.
 */
export function Packs({ children }: { children: string }): ReactNode {
  const parts = children.split(/(\d+-packs?)/);
  return parts.map((part, index) =>
    index % 2 ? (
      <span key={index} className="nowrap">
        {part}
      </span>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}
