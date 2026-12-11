import { useCallback, useMemo, useState } from "react";

/** Why Save is waiting, in plain words (slice M-Q1 review). */
export const PHOTO_SAVE_HOLD_REASON =
  "Save is waiting for the photo above: it's still uploading, or being checked.";

/**
 * Holds a form's Save while any of its photo fields is busy: a new photo still uploading for it,
 * or its photo being checked against a changed rule. Each PhotoPicker reports through
 * `onCheckingChange={hold.track("logo")}`; `holding` is true while any of them is busy.
 */
export function usePhotoSaveHold() {
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const track = useCallback(
    (field: string) => (checking: boolean) =>
      setBusy((current) =>
        Boolean(current[field]) === checking ? current : { ...current, [field]: checking },
      ),
    [],
  );
  const holding = useMemo(() => Object.values(busy).some(Boolean), [busy]);
  return { holding, track };
}
