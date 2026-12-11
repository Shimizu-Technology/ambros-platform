import type { AdminMosaicMediaRef } from "../types/admin";

/**
 * The two photo rules a saved homepage photo can follow (MediaSlots on the API):
 * - open_page: the homepage slots and the mosaic (no supplier photos still waiting on approval);
 * - open_corporate: the founder story photos, like the history stops (supplier photos are fine in
 *   preview; production already refuses them through `serveable_in_current_mode`).
 */
export type SavedPhotoRule = "open_page" | "open_corporate";

/** Why a saved photo is hidden on the public site under its slot's rule, in plain words. */
export function savedPhotoBlockers(
  media: AdminMosaicMediaRef,
  rule: SavedPhotoRule = "open_page",
): string[] {
  const reasons: string[] = [];
  if (media.usage_scope !== "open_corporate" && media.usage_scope !== "archival_corporate") {
    reasons.push("Not an open corporate photo");
  }
  if (media.depicts_alcohol_or_tobacco) reasons.push("Shows alcohol or tobacco");
  if (rule === "open_page" && media.needs_supplier_clearance) {
    reasons.push("Needs supplier clearance");
  }
  if (media.shows_minors) reasons.push("Shows minors");
  if (!media.serveable_in_current_mode) reasons.push("License not cleared for this site");
  return reasons;
}

/**
 * A saved photo for a PhotoPicker field to show without asking the picker (view-only staff),
 * with the server's verdict kept: the open-page flag only decides open-page slots.
 */
export function savedFallback(
  saved: AdminMosaicMediaRef | null | undefined,
  rule: SavedPhotoRule = "open_page",
) {
  if (!saved) return null;
  const reasons = savedPhotoBlockers(saved, rule).map((reason) => `${reason}.`);
  const serverRefused = rule === "open_page" && saved.open_page_safe === false;
  return {
    id: saved.id,
    alt_text: saved.alt_text,
    url: saved.url,
    eligible: serverRefused ? false : reasons.length === 0,
    reasons,
    waiting_for_approval: saved.waiting_for_approval ?? false,
  };
}
