import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, X, XCircle } from "lucide-react";
import { Button, IconButton } from "./Button";
import { cx } from "./cx";

export interface ToastProps {
  /** Nothing shows while this is null. */
  message: string | null;
  tone?: "success" | "error";
  onDismiss: () => void;
  /** Hides itself after this long; 0 keeps it until dismissed. Errors stay until dismissed. */
  durationMs?: number;
  /** Change it to show the same message again and restart the timer. */
  nonce?: number;
  /** One follow-up button inside the toast, such as Undo. */
  action?: { label: string; onClick: () => void };
}

/**
 * A short confirmation ("Saved.") over the layout at the top center, so it never pushes the page
 * around (UI-07). Success hides after 5 seconds; errors stay until dismissed.
 */
export function Toast({
  message,
  tone = "success",
  onDismiss,
  durationMs = 5000,
  nonce,
  action,
}: ToastProps) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!message || tone === "error" || durationMs <= 0) return;
    const timer = window.setTimeout(() => dismissRef.current(), durationMs);
    return () => window.clearTimeout(timer);
  }, [message, tone, durationMs, nonce]);

  if (typeof document === "undefined") return null;
  const Icon = tone === "error" ? XCircle : CheckCircle2;
  return createPortal(
    <div
      aria-live={tone === "error" ? "assertive" : "polite"}
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex justify-center px-4"
    >
      {message && (
        <div
          role={tone === "error" ? "alert" : "status"}
          data-testid="toast"
          className={cx(
            "pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border py-1 pl-4 pr-1 text-[15px] shadow-lg",
            "transition-[opacity,transform] duration-200 ease-out starting:-translate-y-2 starting:opacity-0 motion-reduce:transition-none",
            tone === "error"
              ? "border-red-200 bg-red-50 text-red-900"
              : "border-emerald-200 bg-emerald-50 text-emerald-900",
          )}
        >
          <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 py-2">{message}</span>
          {action && (
            <Button
              variant="quiet"
              className="underline underline-offset-2"
              onClick={action.onClick}
            >
              {action.label}
            </Button>
          )}
          <IconButton
            label="Dismiss"
            icon={<X className="h-4 w-4" aria-hidden="true" />}
            onClick={onDismiss}
          />
        </div>
      )}
    </div>,
    document.body,
  );
}
