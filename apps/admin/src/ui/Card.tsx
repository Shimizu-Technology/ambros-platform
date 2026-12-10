import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/** A white panel with a hairline border. Every admin panel uses this one look. */
export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={cx("rounded-xl border border-hairline bg-white p-5 sm:p-6", className)}
    >
      {children}
    </div>
  );
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  description?: ReactNode;
  /** Something small beside the title, such as a Toggle. */
  aside?: ReactNode;
  /** The action bar under the body (Save, Cancel). */
  footer?: ReactNode;
  headingLevel?: "h2" | "h3";
}

/** A Card with a title, an optional one-line description, a body and an optional action bar. */
export function Section({
  title,
  description,
  aside,
  footer,
  headingLevel = "h2",
  className,
  children,
  ...rest
}: SectionProps) {
  const Heading = headingLevel;
  const headingId = rest.id ? `${rest.id}-heading` : undefined;
  return (
    <section
      aria-labelledby={headingId}
      {...rest}
      className={cx("rounded-xl border border-hairline bg-white", className)}
    >
      <div className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <Heading id={headingId} className="text-base font-bold text-neutral-950">
              {title}
            </Heading>
            {description && <p className="text-sm text-neutral-600">{description}</p>}
          </div>
          {aside}
        </div>
        {children}
      </div>
      {footer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-5 py-4 sm:px-6">
          {footer}
        </div>
      )}
    </section>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons on the right. They never wrap or shrink. */
  actions?: ReactNode;
}

/**
 * One title and one line per screen, with an action slot that never wraps. The title is the
 * page's only h1, and every screen uses this one size.
 */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div
      data-testid="page-header"
      className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-950">{title}</h1>
        {description && (
          <p className="mt-1 max-w-prose text-[15px] text-neutral-600">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-nowrap items-center gap-2">{actions}</div>}
    </div>
  );
}
