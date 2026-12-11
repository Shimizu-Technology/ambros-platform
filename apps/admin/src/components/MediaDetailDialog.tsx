import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, Check, ImageOff, RefreshCw, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  answerErrors,
  answersFromPhoto,
  changedAttributes,
  photoStatus,
  type AnswerErrors,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import { canOpen } from "../lib/sections";

/** "12 Dec 2026", in Guam time. */
function approvalDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Pacific/Guam",
  });
}
import type {
  AdminMeResponse,
  AdminSectionId,
  MediaLibraryAccess,
  MediaPhotoDetail,
} from "../types/admin";
import {
  ApiErrorMessage,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  InlineStatus,
  forgetScrollPosition,
} from "../ui";
import { FocalPointArea } from "./FocalPointArea";
import { MediaAnswersFields, MediaAnswersSummary } from "./MediaAnswersFields";

export const REPLACE_RIGHTS_REASON =
  "This photo is cleared for the live site, so only the Owner or a marketing lead can replace it.";

export interface MediaDetailDialogProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  photoId: number | null;
  access: MediaLibraryAccess;
  onClose: () => void;
  /** A change was saved: refresh the list (and say so). */
  onChanged: (message: string) => void;
  onReplace: (detail: MediaPhotoDetail) => void;
  onNavigate: (section: AdminSectionId) => void;
  /** Bumped after a replacement finishes, to load the photo again. */
  reloadKey?: number;
  /**
   * Bumped when the upload tray finishes (or refuses) this photo: its picture and status are
   * refreshed, never the answers someone may be editing.
   */
  imageRefreshKey?: number;
}

/**
 * One photo: a large preview with its focus point, its answers, where it can be used and where it
 * is used, and (for people who manage the library) Replace and Archive. Every change goes through
 * the API, whose guard names the places a change would break.
 */
export function MediaDetailDialog({
  api,
  me,
  photoId,
  access,
  onClose,
  onChanged,
  onReplace,
  onNavigate,
  reloadKey = 0,
  imageRefreshKey = 0,
}: MediaDetailDialogProps) {
  const [detail, setDetail] = useState<MediaPhotoDetail | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [answers, setAnswers] = useState<PhotoAnswers | null>(null);
  const [errors, setErrors] = useState<AnswerErrors>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [focal, setFocal] = useState<string | null>(null);
  const [focalSaving, setFocalSaving] = useState(false);
  const [focalError, setFocalError] = useState<unknown>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<unknown>(null);

  // Each load gets a ticket; a slow answer for an earlier photo (or an earlier load) is dropped.
  const ticketRef = useRef(0);
  // A focus-point save belongs to the photo shown when it started: bumped only when the photo
  // changes (or is reloaded after a replacement), not by the reload a Save changes does.
  const focalTicketRef = useRef(0);
  // A picture refresh (imageRefreshKey) belongs to the photo open when it started.
  const imageTicketRef = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++ticketRef.current;
    if (photoId === null) return;
    setLoadError(null);
    try {
      const next = await api.getLibraryPhoto(photoId);
      if (ticket !== ticketRef.current) return;
      setDetail(next);
      // Known limit: "Are there people?" isn't stored, so a saved photo reopens as "Yes" with its
      // under-21 answer; a "No people" photo shows "Yes" + "No", which saves the same fields.
      setAnswers(answersFromPhoto(next.media_asset));
      setFocal(next.media_asset.focal_point);
      setErrors({});
      setSaveError(null);
    } catch (error) {
      if (ticket !== ticketRef.current) return;
      setLoadError(error);
    }
  }, [api, photoId]);

  useEffect(() => {
    setDetail(null);
    setAnswers(null);
    // A save or its error for the photo shown before never carries over to this one, nor does a
    // picture refresh still out for it.
    focalTicketRef.current += 1;
    imageTicketRef.current += 1;
    setFocalSaving(false);
    setFocalError(null);
    void load();
  }, [load, reloadKey]);

  // Only the picture and status: the answers (and any unsaved edits to them) stay as they are.
  useEffect(() => {
    if (!imageRefreshKey || photoId === null) return;
    const ticket = ++imageTicketRef.current;
    const id = photoId;
    void api
      .getLibraryPhoto(id)
      .then((next) => {
        if (ticket !== imageTicketRef.current) return;
        setDetail((current) =>
          current && current.media_asset.id === next.media_asset.id
            ? {
                ...current,
                media_asset: {
                  ...current.media_asset,
                  status: next.media_asset.status,
                  refusal_reason: next.media_asset.refusal_reason,
                  url: next.media_asset.url,
                  thumb_url: next.media_asset.thumb_url,
                  variants: next.media_asset.variants,
                  width: next.media_asset.width,
                  height: next.media_asset.height,
                  object_key: next.media_asset.object_key,
                },
                // Where it can be used follows its status (it was "still processing" before).
                can_be_used_on: next.can_be_used_on,
              }
            : current,
        );
      })
      .catch(() => {
        // The picture stays as it was; the panel's own Reload still works.
      });
    // A refresh per bump, for the photo open now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageRefreshKey]);

  const photo = detail?.media_asset ?? null;
  const canManage = access.manage_library && photo !== null && photo.status !== "archived";
  const editable = canManage && photo?.status !== "refused";
  const status = photo ? photoStatus(photo) : null;
  const image = photo ? (photo.variants.large ?? photo.variants.medium ?? photo.url) : null;
  const focalChanged = photo !== null && (focal ?? null) !== (photo.focal_point ?? null);

  async function save() {
    if (!photo || !answers) return;
    const nextErrors = answerErrors(answers);
    setErrors(nextErrors);
    setSaveError(null);
    if (Object.keys(nextErrors).length > 0) return;
    const changes = changedAttributes(photo, answers, access.clear_rights);
    // A focus point moved but not saved on its own goes with the answers, never lost by them.
    if (focalChanged && focal) changes.focal_point = focal;
    if (Object.keys(changes).length === 0) {
      onChanged("Nothing changed.");
      return;
    }
    setSaving(true);
    try {
      await api.updateLibraryPhoto(photo.id, changes);
      await load();
      onChanged("Saved.");
    } catch (error) {
      setSaveError(error);
    } finally {
      setSaving(false);
    }
  }

  async function saveFocal() {
    if (!photo || !focal) return;
    setFocalSaving(true);
    setFocalError(null);
    // Another photo since the save began: its answer must not land there.
    const ticket = focalTicketRef.current;
    try {
      // Only the photo and its focus point change: answers being edited stay as they are.
      const saved = await api.updateLibraryPhoto(photo.id, { focal_point: focal });
      if (ticket !== focalTicketRef.current) {
        onChanged("Focus point saved.");
        return;
      }
      setDetail((current) =>
        current && current.media_asset.id === saved.media_asset.id
          ? { ...current, media_asset: saved.media_asset }
          : current,
      );
      setFocal(saved.media_asset.focal_point);
      onChanged("Focus point saved.");
    } catch (error) {
      if (ticket === focalTicketRef.current) setFocalError(error);
    } finally {
      // A newer photo owns the saving state now; this late answer leaves it alone.
      if (ticket === focalTicketRef.current) setFocalSaving(false);
    }
  }

  async function archive() {
    if (!photo) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      await api.archiveLibraryPhoto(photo.id);
      setConfirmArchive(false);
      onChanged("Photo archived.");
      onClose();
    } catch (error) {
      setArchiveError(error);
      // "Still used in…": show the places again, fresh.
      if (error instanceof AdminApiError && error.code === "media_in_use") void load();
    } finally {
      setArchiving(false);
    }
  }

  const replaceBlocked = photo !== null && photo.cleared_for_live && !access.clear_rights;

  return (
    <>
      <Dialog
        open={photoId !== null}
        onClose={onClose}
        title="About this photo"
        data-testid="media-detail-dialog"
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose} fullWidthOnMobile>
              Close
            </Button>
          </div>
        }
      >
        {loadError !== null && (
          <ApiErrorMessage
            error={loadError}
            fallback="We couldn't open this photo. Try again."
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            }
          />
        )}
        {!photo && loadError === null && (
          <p className="text-[15px] text-neutral-600" role="status">
            Loading the photo…
          </p>
        )}

        {photo && status && answers && (
          <>
            <div className="space-y-2">
              {image ? (
                <FocalPointArea
                  image={image}
                  alt={photo.alt_text}
                  value={focal}
                  editable={editable}
                  onChange={setFocal}
                />
              ) : (
                <div className="flex h-40 items-center justify-center rounded-sm bg-neutral-100 text-neutral-500">
                  <ImageOff className="h-8 w-8" aria-hidden="true" />
                  <span className="sr-only">No preview yet</span>
                </div>
              )}
              {editable && (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="min-w-0 flex-1 text-sm text-neutral-600">
                    Click the most important part of the photo. Pages that crop it keep that part in
                    view.
                  </p>
                  <Button
                    variant="secondary"
                    onClick={() => void saveFocal()}
                    disabled={!focalChanged}
                    loading={focalSaving}
                    loadingLabel="Saving…"
                  >
                    Save focus point
                  </Button>
                </div>
              )}
              {focalError !== null && (
                <ApiErrorMessage
                  error={focalError}
                  fallback="The focus point didn't save. Try again."
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={status.tone}>{status.label}</Badge>
              {photo.needs_supplier_clearance && photo.status === "ready" && (
                <Badge tone="warning">Waiting on supplier OK</Badge>
              )}
            </div>
            {photo.waiting_for_approval && (
              <InlineStatus tone="warning" data-testid="photo-waiting-for-approval">
                <p className="font-semibold">
                  {access.clear_rights ? "Waiting for your approval" : "Waiting for approval"}
                </p>
                <p>
                  {access.clear_rights
                    ? "The live site won't show this photo, or the records it's on, until you approve it. Choose who owns it below, then save."
                    : "The live site won't show this photo, or the records it's on, until the Owner or a marketing lead approves it."}
                </p>
              </InlineStatus>
            )}
            {photo.supplier_approved_at && (
              <p className="text-[15px] text-neutral-700" data-testid="photo-supplier-approval">
                {`The supplier approved it on ${approvalDate(photo.supplier_approved_at)}`}
                {photo.supplier_approved_by ? ` (recorded by ${photo.supplier_approved_by})` : ""}.
                {photo.supplier_approval_note ? ` How: ${photo.supplier_approval_note}` : ""}
              </p>
            )}
            {photo.status === "refused" && (
              <InlineStatus tone="error">
                {photo.refusal_reason ?? "We couldn't use this photo. Try a different one."}
              </InlineStatus>
            )}
            {photo.status === "processing" && (
              <InlineStatus tone="info">Getting this photo ready…</InlineStatus>
            )}

            <section aria-labelledby="photo-answers" className="space-y-3">
              <h3 id="photo-answers" className="text-base font-bold text-neutral-950">
                About the photo
              </h3>
              {editable ? (
                <>
                  <MediaAnswersFields
                    answers={answers}
                    onChange={setAnswers}
                    errors={errors}
                    canClearRights={access.clear_rights}
                    savedOwner={answersFromPhoto(photo).owner}
                    disabled={saving}
                  />
                  {saveError !== null && (
                    <ApiErrorMessage error={saveError} fallback="That didn't save. Try again." />
                  )}
                  <Button
                    variant="primary"
                    onClick={() => void save()}
                    loading={saving}
                    loadingLabel="Saving…"
                    fullWidthOnMobile
                  >
                    Save changes
                  </Button>
                </>
              ) : (
                <MediaAnswersSummary answers={answers} />
              )}
            </section>

            <section aria-labelledby="photo-places" className="space-y-2">
              <h3 id="photo-places" className="text-base font-bold text-neutral-950">
                Can be used on
              </h3>
              <ul className="divide-y divide-hairline rounded-lg border border-hairline">
                {detail!.can_be_used_on.map((place) => (
                  <li key={place.key} className="flex gap-3 px-3 py-2.5 text-[15px]">
                    {place.allowed ? (
                      <Check
                        className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                        aria-hidden="true"
                      />
                    ) : (
                      <X className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-neutral-900">
                        {place.label}
                        <span className="sr-only">{place.allowed ? ": yes" : ": no"}</span>
                      </p>
                      {!place.allowed && place.reasons.length > 0 && (
                        <p className="text-neutral-600">{place.reasons.join(" ")}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="photo-usages" className="space-y-2">
              <h3 id="photo-usages" className="text-base font-bold text-neutral-950">
                Where it's used
              </h3>
              {detail!.usages.length === 0 ? (
                <p className="text-[15px] text-neutral-600">Not used anywhere yet.</p>
              ) : (
                <ul className="space-y-1" data-testid="photo-usages">
                  {detail!.usages.map((usage) => {
                    const section = usage.section as AdminSectionId;
                    const linkable = canOpen(me, section);
                    return (
                      <li key={`${usage.record_type}-${usage.record_id}-${usage.label}`}>
                        {linkable ? (
                          <a
                            href={`?section=${section}`}
                            onClick={(event) => {
                              event.preventDefault();
                              // A new screen starts at its top: closing must not scroll back.
                              forgetScrollPosition();
                              onClose();
                              onNavigate(section);
                            }}
                            className="inline-flex min-h-11 items-center text-[15px] font-semibold text-neutral-900 underline underline-offset-2"
                          >
                            {usage.label}
                            {usage.hidden && " (hidden)"}
                          </a>
                        ) : (
                          <span className="inline-flex min-h-11 items-center text-[15px] text-neutral-800">
                            {usage.label}
                            {usage.hidden && " (hidden)"}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {canManage && (
              <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
                {photo.status === "ready" && (
                  <Button
                    variant="secondary"
                    icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => onReplace(detail!)}
                    disabled={replaceBlocked}
                    disabledReason={replaceBlocked ? REPLACE_RIGHTS_REASON : undefined}
                  >
                    Replace photo
                  </Button>
                )}
                <Button
                  variant="danger"
                  icon={<Archive className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => {
                    setArchiveError(null);
                    setConfirmArchive(true);
                  }}
                >
                  Archive
                </Button>
              </div>
            )}
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={confirmArchive}
        title="Archive this photo?"
        message="It disappears from every photo list, so nobody can choose it again. Photos that are in use can't be archived."
        confirmLabel="Archive"
        busyLabel="Archiving…"
        busy={archiving}
        onConfirm={() => void archive()}
        onCancel={() => setConfirmArchive(false)}
        status={
          archiveError !== null ? (
            <ApiErrorMessage
              error={archiveError}
              fallback="The photo wasn't archived. Try again."
            />
          ) : null
        }
      />
    </>
  );
}
