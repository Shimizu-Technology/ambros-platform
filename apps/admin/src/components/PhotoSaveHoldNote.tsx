import { PHOTO_SAVE_HOLD_TEXT, type PhotoHoldReason } from "../lib/photoSaveHold";

/** The plain reason beside a Save that waits for a photo (lib/photoSaveHold.ts). */
export function PhotoSaveHoldNote({ reason }: { reason: PhotoHoldReason | null }) {
  if (!reason) return null;
  return (
    <p className="text-sm text-neutral-700" role="status" data-testid="photo-save-hold">
      {PHOTO_SAVE_HOLD_TEXT[reason]}
    </p>
  );
}
