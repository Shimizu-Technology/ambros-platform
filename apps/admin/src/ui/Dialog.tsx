import {
  useId,
  useLayoutEffect,
  useRef,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button, IconButton } from "./Button";
import { cx } from "./cx";

// Open dialogs, newest last: Escape and the focus trap only act for the top one, so a confirm
// opened over the Person dialog closes alone.
const openStack: string[] = [];

// The page stays locked while any dialog is open: the first to open saves the page's own
// overflow and the last to close restores it, whatever order they close in.
let scrollLocks = 0;
let savedOverflow = "";
function lockScroll() {
  if (scrollLocks === 0) savedOverflow = document.body.style.overflow;
  scrollLocks += 1;
  document.body.style.overflow = "hidden";
}
function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Accessible name when `title` is not plain text (or should read differently). */
  ariaLabel?: string;
  description?: ReactNode;
  children?: ReactNode;
  /** The action bar at the bottom (Save, Cancel). */
  footer?: ReactNode;
  /** Close button label for screen readers. */
  closeLabel?: string;
  /** Element to focus on open; defaults to the close button. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /**
   * Element to focus on close. Defaults to whatever had focus when the dialog opened; pass it
   * when the opener may be disabled by then (a button that is busy while the dialog loads).
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
  role?: "dialog" | "alertdialog";
  size?: "sm" | "md" | "lg";
  /** Replaces the plain header (for a custom banner); must include its own close control. */
  header?: ReactNode;
  /** Show the X button in the header (confirmations hide it; Cancel is in the footer). */
  showClose?: boolean;
  /** Wrap the panel in a form (Enter submits). */
  onSubmit?: () => void;
  "data-testid"?: string;
}

const SIZE = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-2xl" };

/**
 * A modal: a bottom sheet on phones, centered on larger screens. Focus moves in, Tab stays inside,
 * Escape closes it, and focus returns to where it was.
 */
export function Dialog({
  open,
  onClose,
  title,
  ariaLabel,
  description,
  children,
  footer,
  closeLabel = "Close",
  initialFocusRef,
  returnFocusRef,
  role = "dialog",
  size = "lg",
  header,
  showClose = true,
  onSubmit,
  ...rest
}: DialogProps) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  // Capture the opener before the dialog renders and steals focus.
  const openerRef = useRef<HTMLElement | null>(null);
  if (!open) {
    openerRef.current = null;
  } else if (openerRef.current === null && typeof document !== "undefined") {
    openerRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
  }

  useLayoutEffect(() => {
    if (!open) return;
    openStack.push(id);
    const target = initialFocusRef?.current ?? closeRef.current ?? panelRef.current;
    target?.focus();
    lockScroll();
    const opener = openerRef.current;
    const returnTo = returnFocusRef;
    return () => {
      const index = openStack.lastIndexOf(id);
      if (index >= 0) openStack.splice(index, 1);
      unlockScroll();
      const back = returnTo?.current ?? opener;
      if (back && back.isConnected) back.focus();
    };
    // Focus handling runs once per open; refs are read at that moment on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  // A layout effect, like the focus move above: the dialog listens for Escape the moment it is on
  // screen. A passive effect could run after a quick Escape, which was then lost (a flaky
  // RolesView test in CI; see dialogTiming.test.tsx).
  useLayoutEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (openStack[openStack.length - 1] !== id) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      const panel = panelRef.current;
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, id]);

  if (!open || typeof document === "undefined") return null;

  const titleId = `${id}-title`;
  const descriptionId = description ? `${id}-description` : undefined;
  const body = (
    <>
      {header ?? (
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4 sm:px-6">
          <div className="min-w-0 pt-2">
            <h2 id={titleId} className="text-lg font-bold text-neutral-950">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1 text-[15px] text-neutral-600">
                {description}
              </p>
            )}
          </div>
          {showClose && (
            <IconButton
              ref={closeRef}
              label={closeLabel}
              icon={<X className="h-5 w-5" aria-hidden="true" />}
              onClick={() => onCloseRef.current()}
            />
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
      {footer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-5 py-4 sm:px-6">
          {footer}
        </div>
      )}
    </>
  );

  return createPortal(
    <div
      className={cx(
        "fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4",
        "transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none",
      )}
      onMouseDown={(event) => {
        // A click on the dim backdrop closes, like Escape. Clicks inside the panel don't.
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        data-testid={rest["data-testid"]}
        className={cx(
          "flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-xl",
          "transition-transform duration-200 ease-out starting:translate-y-4 motion-reduce:transition-none",
          SIZE[size],
        )}
      >
        {onSubmit ? (
          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              // React bubbles events through the portal: a dialog opened inside a page form must
              // never submit that form too.
              event.stopPropagation();
              onSubmit();
            }}
          >
            {body}
          </form>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">{body}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  /** A question naming the thing: "Delete the 'CG events' role?" */
  title: string;
  /** What happens, in one or two plain sentences. */
  message?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  busyLabel?: string;
  /** `danger` for anything that removes access or data. */
  tone?: "danger" | "primary";
  /** Status or error under the message (for example an API error from the confirm). */
  status?: ReactNode;
}

/**
 * The one confirmation: a question, what will happen, then Cancel and the action in the same
 * place on every screen. Focus starts on Cancel so Enter never confirms by accident.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  busy = false,
  busyLabel,
  tone = "danger",
  status,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={title}
      role="alertdialog"
      size="sm"
      initialFocusRef={cancelRef}
      showClose={false}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={cancelRef}
            variant="secondary"
            onClick={onCancel}
            disabled={busy}
            fullWidthOnMobile
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            loading={busy}
            loadingLabel={busyLabel}
            fullWidthOnMobile
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {message && <div className="text-[15px] leading-relaxed text-neutral-800">{message}</div>}
      {children}
      {status}
    </Dialog>
  );
}
