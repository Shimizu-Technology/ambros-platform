import { useCallback, useMemo, useState } from "react";

/**
 * Why a photo field is busy (slice M-Q1): a new photo still waiting for its answers, still
 * uploading, or a photo being checked against the spot's rule.
 */
export type PhotoHoldReason = "answers" | "uploading" | "checking";

/** Why Save is waiting, in plain words, by reason. */
export const PHOTO_SAVE_HOLD_TEXT: Record<PhotoHoldReason, string> = {
  answers: "Save is waiting for your answers about the new photo above.",
  uploading: "Save is waiting for the new photo above to finish uploading.",
  checking: "Save is waiting while the photo above is checked.",
};

/** The reason that matters most when several fields are busy: the one staff can act on first. */
const ORDER: PhotoHoldReason[] = ["answers", "uploading", "checking"];

/**
 * Holds a form's Save while any of its photo fields is busy. Each PhotoPicker reports through
 * `onCheckingChange={hold.track("logo")}`; `holding` is true while any of them is busy, and
 * `reason` says why (for PhotoSaveHoldNote).
 */
export function usePhotoSaveHold() {
  const [busy, setBusy] = useState<Record<string, PhotoHoldReason | null>>({});
  const track = useCallback(
    (field: string) =>
      (checking: boolean, reason: PhotoHoldReason = "checking") =>
        setBusy((current) => {
          const next = checking ? reason : null;
          return (current[field] ?? null) === next ? current : { ...current, [field]: next };
        }),
    [],
  );
  const reason = useMemo(() => {
    const reasons = new Set(Object.values(busy).filter(Boolean));
    return ORDER.find((r) => reasons.has(r)) ?? null;
  }, [busy]);
  return { holding: reason !== null, reason, track };
}
