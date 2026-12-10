import { useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  EMPTY_ANSWERS,
  PHOTO_ACCEPT,
  answerErrors,
  answersFromPhoto,
  attributesFromAnswers,
  changedAttributes,
  checkPhotoFile,
  type AnswerErrors,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import type { LibraryPhoto, MediaLibraryAccess, MediaUploadPollResponse } from "../types/admin";
import { ApiErrorMessage, Button, Dialog, Field, InlineStatus, OptionList, Select } from "../ui";
import { cx } from "../ui/cx";
import { MediaAnswersFields } from "./MediaAnswersFields";

type Phase = "form" | "sending" | "finishing" | "processing" | "ready" | "refused" | "slow";

export interface MediaUploadDialogProps {
  api: AdminApiClient;
  open: boolean;
  onClose: () => void;
  access: MediaLibraryAccess;
  /** A photo to replace (the same flow, keeping the photo and everywhere it's used). */
  replacing?: LibraryPhoto | null;
  /** Called when a photo finished (ready or refused), so the list can refresh. */
  onFinished: (photo: LibraryPhoto | null) => void;
  pollMs?: number;
  /** How long "Getting your photo ready…" waits before saying it's taking a while. */
  slowAfterMs?: number;
}

/**
 * Add a photo, or replace one: pick it (or drop it on a computer), answer the plain questions, and
 * it goes straight to storage with the presigned POST. Then the server checks and resizes it, and
 * the dialog says "Getting your photo ready…" until it's ready or refused, with the plain reason.
 */
export function MediaUploadDialog({
  api,
  open,
  onClose,
  access,
  replacing = null,
  onFinished,
  pollMs = 1500,
  slowAfterMs = 120_000,
}: MediaUploadDialogProps) {
  const [phase, setPhase] = useState<Phase>("form");
  const [file, setFile] = useState<File | null>(null);
  const [contentType, setContentType] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [answers, setAnswers] = useState<PhotoAnswers>(EMPTY_ANSWERS);
  const [errors, setErrors] = useState<AnswerErrors>({});
  const [slotKey, setSlotKey] = useState("");
  const [branchId, setBranchId] = useState<number | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [progress, setProgress] = useState(0);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [result, setResult] = useState<MediaUploadPollResponse | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const needsSlot = !access.manage_library && !replacing;
  const busy = phase === "sending" || phase === "finishing";
  // The latest callback, so a parent re-render never restarts the status poll.
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });
  const slot = access.upload_slots.find((option) => option.key === slotKey) ?? null;

  // A fresh form every time the dialog opens (and only then: the list refreshing behind it, with
  // a new access object, must not reset a finished upload).
  const wasOpen = useRef(false);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opening) return;
    setPhase("form");
    setFile(null);
    setFileError(null);
    setAnswers(replacing ? answersFromPhoto(replacing) : EMPTY_ANSWERS);
    setErrors({});
    const only = access.upload_slots.length === 1 ? access.upload_slots[0]! : null;
    setSlotKey(only?.key ?? "");
    setBranchId(only?.branches?.length === 1 ? only.branches[0]!.id : null);
    setSlotError(null);
    setApiError(null);
    setProgress(0);
    setUploadId(null);
    setResult(null);
  }, [open, replacing, access.upload_slots]);

  // The picked photo's preview, released when it changes or the dialog closes.
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== "function") {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // "Getting your photo ready…": ask the server until it's ready or refused.
  useEffect(() => {
    if (phase !== "processing" || !uploadId) return;
    let cancelled = false;
    let timer: number | undefined;
    const started = Date.now();
    const poll = async () => {
      try {
        const answer = await api.getMediaUpload(uploadId);
        if (cancelled) return;
        const status = answer.media_upload.status;
        if (status === "ready" || status === "refused" || status === "expired") {
          setResult(answer);
          setPhase(status === "ready" ? "ready" : "refused");
          onFinishedRef.current(answer.media_asset);
          return;
        }
      } catch {
        // A dropped connection while waiting: keep asking until the time runs out.
      }
      if (cancelled) return;
      if (Date.now() - started >= slowAfterMs) {
        setPhase("slow");
        onFinishedRef.current(null);
        return;
      }
      timer = window.setTimeout(poll, pollMs);
    };
    timer = window.setTimeout(poll, pollMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, uploadId, api, pollMs, slowAfterMs]);

  function choose(next: File | null | undefined) {
    if (!next) return;
    const checked = checkPhotoFile(next);
    if ("error" in checked) {
      setFile(null);
      setFileError(checked.error);
      return;
    }
    setFile(next);
    setContentType(checked.contentType);
    setFileError(null);
    setUploadId(null);
    setApiError(null);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    choose(event.dataTransfer.files?.[0]);
  }

  async function submit() {
    setApiError(null);
    const nextErrors = answerErrors(answers);
    setErrors(nextErrors);
    let missingSlot: string | null = null;
    if (needsSlot && !slot) missingSlot = "Choose where the photo will go.";
    else if (needsSlot && slot?.branches && branchId === null) missingSlot = "Choose the island.";
    setSlotError(missingSlot);
    if (!file) setFileError("Choose a photo first.");
    if (!file || missingSlot || Object.keys(nextErrors).length > 0) return;

    let id = uploadId;
    try {
      if (!id) {
        setPhase("sending");
        setProgress(0);
        const started = await api.startMediaUpload({
          purpose: replacing ? "replace" : "create",
          filename: file.name,
          contentType,
          byteSize: file.size,
          slot: needsSlot ? slot!.key : undefined,
          branchId: needsSlot && slot?.branches ? (branchId ?? undefined) : undefined,
          mediaAssetId: replacing?.id,
        });
        await api.sendFileToStorage(started.upload, file, setProgress);
        id = started.media_upload.id;
        setUploadId(id);
      }
      setPhase("finishing");
      const attributes = replacing
        ? changedAttributes(replacing, answers, access.clear_rights)
        : attributesFromAnswers(answers, access.clear_rights);
      await api.finalizeMediaUpload(id, attributes);
      setPhase("processing");
    } catch (error) {
      // The file is already stored when only the answers were refused: fixing them and pressing
      // the button again reuses it. An expired or used upload starts over.
      if (error instanceof AdminApiError && error.code === "upload_not_pending") setUploadId(null);
      if (!id) setUploadId(null);
      setApiError(error);
      setPhase("form");
    }
  }

  function tryAnother() {
    setPhase("form");
    setFile(null);
    setUploadId(null);
    setResult(null);
    setApiError(null);
    inputRef.current?.focus();
  }

  const title = replacing ? "Replace photo" : "Add a photo";
  const done = phase === "ready" || phase === "refused" || phase === "slow";
  const waiting = phase === "processing";

  const footer =
    done || waiting ? (
      <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {phase === "refused" && (
          <Button variant="secondary" onClick={tryAnother} fullWidthOnMobile>
            Try another photo
          </Button>
        )}
        <Button variant={waiting ? "secondary" : "primary"} onClick={onClose} fullWidthOnMobile>
          {waiting ? "Close" : "Done"}
        </Button>
      </div>
    ) : (
      <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={busy} fullWidthOnMobile>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          loadingLabel={phase === "sending" ? "Uploading…" : "Sending answers…"}
          fullWidthOnMobile
        >
          {replacing ? "Replace photo" : "Upload photo"}
        </Button>
      </div>
    );

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      description={
        replacing
          ? "The new photo takes this one's place everywhere it's used. Check the answers below still fit the new photo."
          : undefined
      }
      onSubmit={done || waiting ? undefined : () => void submit()}
      footer={footer}
      data-testid="media-upload-dialog"
    >
      {waiting && (
        <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
          <Loader2
            className="h-8 w-8 animate-spin text-neutral-500 motion-reduce:animate-none"
            aria-hidden="true"
          />
          <p className="text-lg font-semibold text-neutral-950">Getting your photo ready…</p>
          <p className="max-w-sm text-[15px] text-neutral-600">
            We're checking it and making the sizes the websites need. This usually takes a few
            seconds. You can close this; the photo keeps getting ready.
          </p>
        </div>
      )}

      {phase === "ready" && (
        <div className="space-y-4" role="status" data-testid="upload-ready">
          <InlineStatus tone="success">
            {replacing
              ? "The new photo is ready. It now shows everywhere the old one did."
              : "Your photo is ready."}
          </InlineStatus>
          {result?.media_asset?.thumb_url && (
            <img
              src={result.media_asset.thumb_url}
              alt={result.media_asset.alt_text}
              className="mx-auto max-h-60 rounded-sm"
            />
          )}
          {result?.media_asset && !result.media_asset.cleared_for_live && (
            <p className="text-[15px] text-neutral-700">
              It shows as “Not cleared for the live site” until the Owner or a marketing lead checks
              who owns it.
            </p>
          )}
        </div>
      )}

      {phase === "refused" && (
        <InlineStatus tone="error" data-testid="upload-refused">
          <p className="font-semibold">We couldn't use this photo.</p>
          <p>
            {result?.media_upload.refusal_reason ??
              (result?.media_upload.status === "expired"
                ? "The upload took too long and expired. Upload the photo again."
                : "Try a different photo.")}
          </p>
        </InlineStatus>
      )}

      {phase === "slow" && (
        <InlineStatus tone="info">
          This is taking longer than usual. You can close this: the photo shows in the list when
          it's ready.
        </InlineStatus>
      )}

      {!done && !waiting && (
        <>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            data-testid="photo-drop-zone"
            className={cx(
              "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center",
              dragging ? "border-neutral-900 bg-neutral-50" : "border-neutral-300",
            )}
          >
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="The photo you chose"
                className="max-h-48 max-w-full rounded-sm object-contain"
              />
            ) : (
              <ImagePlus className="h-8 w-8 text-neutral-400" aria-hidden="true" />
            )}
            {file ? (
              <p className="max-w-full break-words text-[15px] text-neutral-800">
                {file.name} ({(file.size / 1_048_576).toFixed(1)} MB)
              </p>
            ) : (
              <p className="hidden text-[15px] text-neutral-700 sm:block">
                Drag a photo here, or choose one.
              </p>
            )}
            <input
              ref={inputRef}
              type="file"
              accept={PHOTO_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              data-testid="photo-file-input"
              onChange={(event) => {
                choose(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <Button
              variant="secondary"
              icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => inputRef.current?.click()}
              disabled={busy}
            >
              {file ? "Choose a different photo" : "Choose a photo"}
            </Button>
            <p className="text-sm text-neutral-600">
              JPG, PNG, WebP or iPhone (HEIC), up to 25 MB.
            </p>
            {fileError && (
              <p role="alert" className="text-sm font-medium text-red-700">
                {fileError}
              </p>
            )}
          </div>

          {phase === "sending" && (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">
                Uploading… {Math.round(progress * 100)}%
              </p>
              <div
                role="progressbar"
                aria-label="Upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                className="h-3 w-full overflow-hidden rounded-full bg-neutral-200"
              >
                <div
                  className="h-full bg-neutral-900 transition-[width] duration-150 motion-reduce:transition-none"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {uploadId && phase === "form" && (
            <InlineStatus tone="info">
              Your photo is uploaded. Fix the answers below, then press{" "}
              {replacing ? "Replace photo" : "Upload photo"} again.
            </InlineStatus>
          )}

          {needsSlot && (
            <div className="space-y-4">
              <Field
                label="Where will this photo go?"
                help="You can add photos for the parts of the website you look after."
                error={slotError && !slot ? slotError : null}
              >
                <Select
                  value={slotKey}
                  disabled={busy}
                  onChange={(event) => {
                    const next = access.upload_slots.find((s) => s.key === event.target.value);
                    setSlotKey(event.target.value);
                    setBranchId(next?.branches?.length === 1 ? next.branches[0]!.id : null);
                  }}
                >
                  <option value="">Choose…</option>
                  <OptionList
                    items={access.upload_slots}
                    getId={(option) => option.key}
                    getText={(option) => option.label}
                  />
                </Select>
              </Field>
              {slot?.branches && slot.branches.length > 1 && (
                <Field label="Which island?" error={slotError && slot ? slotError : null}>
                  <Select
                    value={branchId ?? ""}
                    disabled={busy}
                    onChange={(event) =>
                      setBranchId(event.target.value ? Number(event.target.value) : null)
                    }
                  >
                    <option value="">Choose…</option>
                    <OptionList
                      items={slot.branches}
                      getId={(branch) => branch.id}
                      getText={(branch) => branch.name}
                    />
                  </Select>
                </Field>
              )}
            </div>
          )}

          <MediaAnswersFields
            answers={answers}
            onChange={setAnswers}
            errors={errors}
            canClearRights={access.clear_rights}
            savedOwner={replacing ? answersFromPhoto(replacing).owner : undefined}
            disabled={busy}
          />

          {apiError !== null && (
            <ApiErrorMessage error={apiError} fallback="The photo didn't upload. Try again." />
          )}
          {Object.keys(errors).length > 0 && (
            <p className="text-sm font-medium text-red-700" role="alert">
              Some answers need fixing. Check the questions marked in red.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
