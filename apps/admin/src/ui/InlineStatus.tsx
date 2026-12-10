import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { cx } from "./cx";

export type StatusTone = "error" | "success" | "warning" | "info";

const TONE: Record<StatusTone, { box: string; Icon: typeof Info }> = {
  error: { box: "border-red-200 bg-red-50 text-red-900", Icon: XCircle },
  success: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", Icon: CheckCircle2 },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-900", Icon: AlertTriangle },
  info: { box: "border-neutral-200 bg-neutral-50 text-neutral-800", Icon: Info },
};

export interface InlineStatusProps {
  tone: StatusTone;
  children: ReactNode;
  /** A follow-up action (for example "Try again"), placed at the end of the box. */
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * A form- or page-level message in a box. Errors are always red and announced as alerts;
 * everything else is a polite status. Wrap it in `StatusSlot` to reserve its space.
 */
export function InlineStatus({ tone, children, action, className, ...rest }: InlineStatusProps) {
  const { box, Icon } = TONE[tone];
  return (
    <div
      role={tone === "error" ? "alert" : tone === "warning" ? "note" : "status"}
      data-testid={rest["data-testid"]}
      className={cx(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-[15px]",
        box,
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

/** Reserves room for a message so showing it never moves the controls around it (UI-07). */
export function StatusSlot({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={cx("min-h-6", className)} aria-live="polite">
      {children}
    </div>
  );
}
