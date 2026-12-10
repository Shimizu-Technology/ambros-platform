import { useEffect, useId, useRef } from "react";

/**
 * A small "are you sure?" dialog for a step that can't be undone, like cancelling a pickup. Focus
 * starts on the safe choice; Escape and the scrim keep things as they are; Tab stays inside (focus
 * that strayed outside comes straight back in, as in the Sheet); the page behind doesn't scroll;
 * and closing puts focus back on the button that opened it (the caller may move it on after).
 *
 * The scroll lock is its own class (`confirm-open`), so it never undoes, or is undone by, the
 * Sheet's `locked`.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const messageId = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const keep = useRef<HTMLButtonElement | null>(null);
  // The latest handler, so the document listener below is added once.
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keep.current?.focus();
    const root = document.documentElement;
    root.classList.add("confirm-open");
    return () => {
      root.classList.remove("confirm-open");
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const buttons = Array.from(
        panel.current.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
      );
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first || !last) return;
      if (!panel.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="confirm-layer">
      <div className="confirm-scrim" aria-hidden="true" onClick={onCancel} />
      <div
        ref={panel}
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
      >
        <h2 id={titleId} className="confirm-t">
          {title}
        </h2>
        <p id={messageId} className="confirm-m">
          {message}
        </p>
        <div className="confirm-b">
          <button ref={keep} type="button" className="btn btn-ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn-primary" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
