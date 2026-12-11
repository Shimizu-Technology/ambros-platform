import { useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { AdminApiError, UPLOAD_ABORTED_CODE, type AdminApiClient } from "../lib/api";
import {
  EMPTY_ANSWERS,
  PHOTO_ACCEPT,
  TOBACCO_REFUSAL,
  answerErrors,
  answersFromPhoto,
  attributesFromAnswers,
  changedAttributes,
  checkAttributesFromAnswers,
  checkPhotoFile,
  conflictWarnings,
  conflictsFromDetails,
  nextPollDelay,
  type AnswerErrors,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import type {
  LibraryPhoto,
  MediaLibraryAccess,
  MediaSlotConflict,
  MediaUploadCheckInput,
  MediaUploadPollResponse,
} from "../types/admin";
import { ApiErrorMessage, Button, Dialog, Field, InlineStatus, OptionList, Select } from "../ui";
import { cx } from "../ui/cx";
import { MediaAnswersFields } from "./MediaAnswersFields";

type Phase =
  | "form"
  | "checking"
  | "sending"
  | "finishing"
  | "processing"
  | "ready"
  | "refused"
  | "slow"
  | "stopped";

export const PHOTO_CHANGED_MESSAGE =
  "You chose a different photo, so nothing was uploaded. Check the answers, then upload again.";
export const CHECK_FAILED_NOTE =
  "We couldn't check these answers against this spot just now. They're checked again when you upload.";

/** A file already in storage, waiting for its answers (reused when only the answers failed). */
interface StoredUpload {
  id: string;
  /** Epoch ms after which the API no longer takes it; null when the API didn't say. */
  expiresAt: number | null;
}

/** The API no longer has (or will never take) this stored file: the next try uploads again. */
const STALE_UPLOAD_CODES: ReadonlySet<string> = new Set([
  "upload_not_pending",
  "upload_missing",
  "upload_too_large",
  "media_upload_not_found",
]);
/** Asking again can't help: the person's sign-in or access changed, or the upload is gone. */
const FINAL_POLL_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);
/** Connection or server trouble this many times in a row ends the wait with a message. */
export const MAX_POLL_FAILURES = 5;
export const UPLOAD_STOPPED_MESSAGE = "The upload was stopped. Nothing was saved.";

export interface MediaUploadDialogProps {
  api: AdminApiClient;
  open: boolean;
  onClose: () => void;
  access: MediaLibraryAccess;
  /** A photo to replace (the same flow, keeping the photo and everywhere it's used). */
  replacing?: LibraryPhoto | null;
  /**
   * The spot the photo is for, already known (a PhotoPicker's slot, slice M3): the "Where will
   * this photo go?" question is skipped and the upload is checked against that spot.
   */
  presetSlot?: {
    key: string;
    label: string;
    branchId?: number | null;
    brandId?: number | null;
    brandCategoryId?: number | null;
  };
  /**
   * Answers filled in up front (the slot's site, a description from the record); staff can still
   * change them.
   */
  presetAnswers?: Partial<PhotoAnswers>;
  /** The spot decides the website, so the site question isn't asked (slice M-Q0). */
  siteDecided?: boolean;
  /** How long the spot check waits for answers to stop changing. */
  checkDelayMs?: number;
  /** Called when a photo finished (ready or refused) or may have, so the list can refresh. */
  onFinished: (photo: LibraryPhoto | null, info?: { keptInPhotos: boolean }) => void;
  /** The first status check waits this long; each later one waits longer, up to `maxPollMs`. */
  pollMs?: number;
  maxPollMs?: number;
  /** How long "Getting your photo ready…" waits before saying it's taking a while. */
  slowAfterMs?: number;
}

/**
 * Add a photo, or replace one: pick it (or drop it on a computer), answer the plain questions, and
 * it goes straight to storage with the presigned POST. Then the server checks and resizes it, and
 * the dialog says "Getting your photo ready…" until it's ready or refused, with the plain reason.
 * Cancel, Escape or closing stops an upload in flight; leaving the screen does too.
 */
export function MediaUploadDialog({
  api,
  open,
  onClose,
  access,
  replacing = null,
  presetSlot,
  presetAnswers,
  siteDecided = false,
  checkDelayMs = 300,
  onFinished,
  pollMs = 1500,
  maxPollMs = 10_000,
  slowAfterMs = 120_000,
}: MediaUploadDialogProps) {
  const [phase, setPhase] = useState<Phase>("form");
  const [file, setFile] = useState<File | null>(null);
  const [contentType, setContentType] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [answers, setAnswers] = useState<PhotoAnswers>(EMPTY_ANSWERS);
  const [errors, setErrors] = useState<AnswerErrors>({});
  const [slotKey, setSlotKey] = useState("");
  const [branchId, setBranchId] = useState<number | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [pollError, setPollError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [stored, setStored] = useState<StoredUpload | null>(null);
  const [result, setResult] = useState<MediaUploadPollResponse | null>(null);
  const [dragging, setDragging] = useState(false);
  // What the spot check said about the answers (slice M-Q0). checkedKeyRef names the answers the
  // conflicts on screen are about, so the same answers are never checked again over them (a
  // refusal from finalize stays put); the ticket drops answers to answers that have changed since.
  const [conflicts, setConflicts] = useState<MediaSlotConflict[]>([]);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const checkTicketRef = useRef(0);
  const checkedKeyRef = useRef("");
  // The same, as state, so the page can say when the answers on screen have been checked
  // (data-spot-check, for people's tools and the e2e checks).
  const [checkedKey, setCheckedKey] = useState("");
  function markChecked(key: string) {
    checkedKeyRef.current = key;
    setCheckedKey(key);
  }
  const inputRef = useRef<HTMLInputElement | null>(null);
  // The upload in flight, so Cancel, closing and unmounting can stop it. It is also the one lock
  // on submit: set from the press of the button until that upload ends, and cleared when the
  // dialog closes, so a reopened dialog never waits on an upload from before.
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const needsSlot = !access.manage_library && !replacing && !presetSlot;
  // The file is on its way: it can't be swapped. While the answers are only being checked, a
  // different photo can still be chosen, and that drops the upload in progress.
  const sending = phase === "sending" || phase === "finishing";
  const busy = phase === "checking" || sending;
  // The photo chosen now, read after the check so a photo swapped meanwhile is never sent.
  const fileRef = useRef<File | null>(null);
  // "Save to Photos only" was chosen for the upload in flight (told to onFinished).
  const keptInPhotosRef = useRef(false);
  // The latest callback, so a parent re-render never restarts the status poll.
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });
  const slot = access.upload_slots.find((option) => option.key === slotKey) ?? null;

  // The spot a new photo is for, when one is known: the picker's, or the one staff chose.
  const checkTarget: Omit<MediaUploadCheckInput, "answers"> | null = replacing
    ? null
    : presetSlot
      ? {
          slot: presetSlot.key,
          branchId: presetSlot.branchId ?? null,
          brandId: presetSlot.brandId ?? null,
          brandCategoryId: presetSlot.brandCategoryId ?? null,
        }
      : // Staff choosing a spot here: an island spot waits until the island is chosen.
        needsSlot && slot && !(slot.branches && branchId === null)
        ? { slot: slot.key, branchId: slot.branches ? branchId : null }
        : null;
  const checkAnswers = checkAttributesFromAnswers(answers, access.clear_rights);
  const checkInput: MediaUploadCheckInput | null = checkTarget
    ? { ...checkTarget, answers: checkAnswers }
    : null;
  const checkKey = checkInput ? JSON.stringify(checkInput) : "";
  // The answers on screen now: an answer to older answers is never shown over them.
  const latestKeyRef = useRef(checkKey);
  useEffect(() => {
    latestKeyRef.current = checkKey;
  });

  // Each change of answer is checked once typing and tapping settle, before anything uploads.
  // Answers already checked aren't asked about again.
  useEffect(() => {
    if (!open || phase !== "form") return;
    if (checkKey === checkedKeyRef.current) return;
    const ticket = ++checkTicketRef.current;
    if (!checkInput) {
      markChecked("");
      setConflicts([]);
      setCheckNote(null);
      return;
    }
    // Still the answers this request was about, and no newer request has started since.
    // A check the answers (or an upload) have moved on from is stopped, not just ignored.
    const controller = new AbortController();
    const current = () =>
      !controller.signal.aborted &&
      ticket === checkTicketRef.current &&
      latestKeyRef.current === checkKey &&
      mountedRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const answer = await api.checkMediaUpload(checkInput, controller.signal);
        if (!current()) return;
        markChecked(checkKey);
        setConflicts(answer.conflicts);
        setCheckNote(null);
      } catch {
        if (!current()) return;
        // No answer is not a "no": nothing stays locked, and finalize checks again.
        markChecked("");
        setConflicts([]);
        setCheckNote(CHECK_FAILED_NOTE);
      }
    }, checkDelayMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // checkKey is checkInput as text: a new object with the same answers isn't a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, phase, checkKey, checkDelayMs, api]);

  // Leaving the screen stops an upload and keeps it from finishing behind the person's back.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  // Read when the dialog opens only: a parent re-render with a new object never resets the form.
  const presetAnswersRef = useRef(presetAnswers);
  useEffect(() => {
    presetAnswersRef.current = presetAnswers;
  });

  // A fresh form every time the dialog opens (and only then: the list refreshing behind it, with
  // a new access object, must not reset a finished upload). Closing stops an upload in flight.
  const wasOpen = useRef(false);
  // Bumped each time the dialog opens or closes: a request from an earlier session never touches
  // the state of a later one (the dialog stays mounted while closed).
  const sessionRef = useRef(0);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    if (open !== wasOpen.current) sessionRef.current += 1;
    wasOpen.current = open;
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
    }
    if (!opening) return;
    setPhase("form");
    fileRef.current = null;
    keptInPhotosRef.current = false;
    setFile(null);
    setFileError(null);
    setAnswers(
      replacing ? answersFromPhoto(replacing) : { ...EMPTY_ANSWERS, ...presetAnswersRef.current },
    );
    setErrors({});
    const only = access.upload_slots.length === 1 ? access.upload_slots[0]! : null;
    setSlotKey(only?.key ?? "");
    setBranchId(only?.branches?.length === 1 ? only.branches[0]!.id : null);
    setSlotError(null);
    setApiError(null);
    setPollError(null);
    setNotice(null);
    setProgress(0);
    setStored(null);
    setResult(null);
    checkTicketRef.current += 1;
    markChecked("");
    setConflicts([]);
    setCheckNote(null);
  }, [open, replacing, access.upload_slots]);

  // The picked photo's preview, released when it changes or the dialog closes.
  useEffect(() => {
    setPreviewFailed(false);
    if (!file || typeof URL.createObjectURL !== "function") {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // "Getting your photo ready…": ask the server, waiting a little longer each time, until the
  // photo is ready or refused. A sign-in, access or missing-upload answer ends the wait at once;
  // connection trouble is retried a few times, then reported.
  const pollingId = phase === "processing" ? (stored?.id ?? null) : null;
  useEffect(() => {
    if (!pollingId) return;
    let cancelled = false;
    let timer: number | undefined;
    let delay = pollMs;
    let failures = 0;
    const started = Date.now();
    const stop = (error: unknown) => {
      setPollError(error);
      setPhase("stopped");
      onFinishedRef.current(null);
    };
    const schedule = () => {
      timer = window.setTimeout(poll, delay);
      delay = nextPollDelay(delay, maxPollMs);
    };
    const poll = async () => {
      try {
        const answer = await api.getMediaUpload(pollingId);
        if (cancelled) return;
        failures = 0;
        const status = answer.media_upload.status;
        if (status === "ready" || status === "refused" || status === "expired") {
          setResult(answer);
          setPhase(status === "ready" ? "ready" : "refused");
          onFinishedRef.current(answer.media_asset, { keptInPhotos: keptInPhotosRef.current });
          return;
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof AdminApiError && FINAL_POLL_STATUSES.has(error.status)) {
          stop(error);
          return;
        }
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) {
          stop(error);
          return;
        }
      }
      if (Date.now() - started >= slowAfterMs) {
        setPhase("slow");
        onFinishedRef.current(null);
        return;
      }
      schedule();
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pollingId, api, pollMs, maxPollMs, slowAfterMs]);

  function choose(next: File | null | undefined) {
    if (!next || sending) return;
    const checked = checkPhotoFile(next);
    if ("error" in checked) {
      // The stored file was the old photo's: it isn't reused for whatever is chosen next.
      fileRef.current = null;
      setFile(null);
      setStored(null);
      setFileError(checked.error);
      return;
    }
    fileRef.current = next;
    setFile(next);
    setContentType(checked.contentType);
    setFileError(null);
    setStored(null);
    setApiError(null);
    setNotice(null);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files?.[0]);
  }

  /** A stored file the API will still take, or null (none, or it has expired). */
  function usableStored(): StoredUpload | null {
    if (!stored) return null;
    if (stored.expiresAt !== null && stored.expiresAt <= Date.now()) return null;
    return stored;
  }

  /**
   * Upload the photo. `keepInPhotos` is the person's explicit "Save to Photos only" when the
   * answers mean it can't go in its spot; without it, a conflict stops the upload before it starts.
   */
  async function submit(keepInPhotos = false) {
    if (abortRef.current) return;
    setApiError(null);
    setNotice(null);
    const nextErrors = answerErrors(answers);
    setErrors(nextErrors);
    let missingSlot: string | null = null;
    if (needsSlot && !slot) missingSlot = "Choose where the photo will go.";
    else if (needsSlot && slot?.branches && branchId === null) missingSlot = "Choose the island.";
    setSlotError(missingSlot);
    if (!file) setFileError("Choose a photo first.");
    // Nothing starts while something is missing, so a check still out stays wanted until here.
    if (!file || missingSlot || Object.keys(nextErrors).length > 0) return;

    // The upload starts: a check still out for earlier answers can't change the warnings now.
    checkTicketRef.current += 1;
    const controller = new AbortController();
    abortRef.current = controller;
    const session = sessionRef.current;
    // This dialog session is still on screen (not closed, reopened or unmounted since).
    const live = () => mountedRef.current && sessionRef.current === session;
    // False once the person cancelled, closed the dialog or left the screen.
    const stillWanted = () => live() && !controller.signal.aborted;
    // The one way back to the form after a stop, whatever step it happened at.
    const stopped = () => {
      if (!live()) return;
      setStored(null);
      setPhase("form");
      setNotice(UPLOAD_STOPPED_MESSAGE);
    };
    // These answers (the form is locked from here on) are the ones checked and the ones sent.
    const checking = keepInPhotos ? null : checkInput;
    const checkingKey = checkKey;
    let current = usableStored();
    try {
      // Ask once more before anything uploads, so an answer the last check hasn't seen yet can't
      // slip through. No answer from the check isn't a "no": finalize checks again.
      if (checking) {
        setPhase("checking");
        checkTicketRef.current += 1;
        let found: MediaSlotConflict[] | null = null;
        try {
          found = (await api.checkMediaUpload(checking, controller.signal)).conflicts;
        } catch {
          found = null;
        }
        if (!stillWanted()) return stopped();
        // A different photo was chosen while the answers were checked: nothing is sent.
        // (A file that couldn't be used already says why, so no second message then.)
        if (fileRef.current !== file) {
          setPhase("form");
          if (fileRef.current) setNotice(PHOTO_CHANGED_MESSAGE);
          return;
        }
        if (found) {
          markChecked(checkingKey);
          setConflicts(found);
          setCheckNote(null);
          if (found.length > 0) {
            setPhase("form");
            return;
          }
        }
      }
      if (!current) {
        setStored(null);
        setPhase("sending");
        setProgress(0);
        const started = await api.startMediaUpload(
          {
            purpose: replacing ? "replace" : "create",
            filename: file.name,
            contentType,
            byteSize: file.size,
            slot: presetSlot ? presetSlot.key : needsSlot ? slot!.key : undefined,
            branchId: presetSlot
              ? (presetSlot.branchId ?? undefined)
              : needsSlot && slot?.branches
                ? (branchId ?? undefined)
                : undefined,
            brandId: presetSlot?.brandId ?? undefined,
            brandCategoryId: presetSlot?.brandCategoryId ?? undefined,
            mediaAssetId: replacing?.id,
          },
          controller.signal,
        );
        if (!stillWanted()) return stopped();
        await api.sendFileToStorage(started.upload, file, setProgress, controller.signal);
        if (!stillWanted()) return stopped();
        const expires = Date.parse(started.media_upload.expires_at ?? "");
        current = {
          id: started.media_upload.id,
          expiresAt: Number.isNaN(expires) ? null : expires,
        };
        setStored(current);
      }
      setPhase("finishing");
      const attributes = replacing
        ? changedAttributes(replacing, answers, access.clear_rights)
        : attributesFromAnswers(answers, access.clear_rights);
      keptInPhotosRef.current = keepInPhotos;
      await api.finalizeMediaUpload(current.id, attributes, { keepInPhotos });
      if (!live()) {
        // The server took it before the person left: the list shows it once it's ready.
        onFinishedRef.current(null);
        return;
      }
      setPhase("processing");
    } catch (error) {
      if (!live()) return;
      if (
        controller.signal.aborted ||
        (error instanceof AdminApiError && error.code === UPLOAD_ABORTED_CODE)
      ) {
        stopped();
        return;
      }
      // The file is already stored when only the answers were refused: fixing them and pressing
      // the button again reuses it. One the API no longer has starts over.
      if (error instanceof AdminApiError && STALE_UPLOAD_CODES.has(error.code)) current = null;
      setStored(current);
      // The server's own spot check caught it: show it under the questions, like the form's check.
      // The background check sees these answers as checked, so it never clears the refusal.
      if (error instanceof AdminApiError && error.code === "slot_conflict") {
        checkTicketRef.current += 1;
        markChecked(checkingKey);
        setConflicts(conflictsFromDetails(error.details));
        setCheckNote(null);
        setPhase("form");
        return;
      }
      setApiError(error);
      setPhase("form");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function tryAnother() {
    setPhase("form");
    fileRef.current = null;
    setFile(null);
    setStored(null);
    setResult(null);
    setApiError(null);
    inputRef.current?.focus();
  }

  /** Cancel: stops an upload in flight and goes back to the form; otherwise closes. */
  function cancel() {
    if (phase === "sending" || phase === "checking") {
      abortRef.current?.abort();
      return;
    }
    onClose();
  }

  const title = replacing ? "Replace photo" : "Add a photo";
  const done = phase === "ready" || phase === "refused" || phase === "slow" || phase === "stopped";
  const waiting = phase === "processing";
  const percent = Math.round(progress * 100);
  const reusable = phase === "form" && usableStored() !== null;
  // The answers mean this photo can't go in its spot: uploading is still possible, but only as an
  // explicit "Save to Photos only".
  const blocked = conflicts.length > 0 && checkTarget !== null && !done && !waiting;
  const spotLabel = presetSlot?.label ?? slot?.label ?? "this spot";
  // Tobacco can't be saved anywhere, so "Save to Photos only" couldn't help: it isn't offered.
  const tobaccoRefused = answers.tobacco === "yes";
  // "done" once the answers on screen have been checked against the spot (data-spot-check).
  const spotCheck = !checkKey ? "none" : checkedKey === checkKey ? "done" : "pending";

  const footer = blocked ? (
    <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button
        variant="secondary"
        onClick={cancel}
        disabled={phase === "finishing"}
        fullWidthOnMobile
      >
        Cancel
      </Button>
      {!tobaccoRefused && (
        <Button
          variant="secondary"
          onClick={() => void submit(true)}
          loading={busy}
          loadingLabel={
            phase === "sending"
              ? `Uploading… ${percent}%`
              : phase === "checking"
                ? "Checking…"
                : "Sending answers…"
          }
          data-testid="upload-keep-in-photos"
          fullWidthOnMobile
        >
          Save to Photos only (can't go here)
        </Button>
      )}
      <Button
        variant="primary"
        onClick={() => inputRef.current?.click()}
        disabled={sending}
        data-testid="upload-choose-different"
        fullWidthOnMobile
      >
        Choose a different photo
      </Button>
    </div>
  ) : done || waiting ? (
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
      <Button
        variant="secondary"
        onClick={cancel}
        disabled={phase === "finishing"}
        fullWidthOnMobile
      >
        Cancel
      </Button>
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        loadingLabel={
          phase === "sending"
            ? `Uploading… ${percent}%`
            : phase === "checking"
              ? "Checking…"
              : "Sending answers…"
        }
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
        // The answers are with the server: wait for it (a second or two), like Cancel does.
        if (phase === "finishing") return;
        // Escape, the X or the backdrop: stop anything in flight, then close.
        abortRef.current?.abort();
        abortRef.current = null;
        onClose();
      }}
      title={title}
      description={
        replacing
          ? "The new photo takes this one's place everywhere it's used. Check the answers below still fit the new photo."
          : presetSlot
            ? blocked
              ? `Where it goes: ${presetSlot.label}.`
              : `Where it goes: ${presetSlot.label}. Once it's ready, it's chosen for you.`
            : undefined
      }
      onSubmit={done || waiting || blocked ? undefined : () => void submit()}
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

      {phase === "stopped" && (
        <ApiErrorMessage
          error={pollError}
          fallback="We couldn't check on this photo. Close this and look for it in the list in a minute."
        />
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
              if (!sending) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            data-testid="photo-drop-zone"
            className={cx(
              "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center",
              dragging ? "border-neutral-900 bg-neutral-50" : "border-neutral-300",
            )}
          >
            {previewUrl && !previewFailed ? (
              <img
                src={previewUrl}
                alt="The photo you chose"
                className="max-h-48 max-w-full rounded-sm object-contain"
                // iPhone (HEIC) photos only preview in Safari; elsewhere, say when it will show.
                onError={() => setPreviewFailed(true)}
              />
            ) : (
              <ImagePlus className="h-8 w-8 text-neutral-400" aria-hidden="true" />
            )}
            {file && previewFailed && (
              <p className="text-sm text-neutral-600">Preview will appear after upload.</p>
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
              disabled={sending}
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

          {notice && phase === "form" && <InlineStatus tone="info">{notice}</InlineStatus>}

          {reusable && (
            <InlineStatus tone="info">
              {blocked
                ? "Your photo is uploaded. Change the answers below if they're wrong, or save it to Photos only."
                : `Your photo is uploaded. Fix the answers below, then press ${
                    replacing ? "Replace photo" : "Upload photo"
                  } again.`}
            </InlineStatus>
          )}

          {checkNote && phase === "form" && (
            <InlineStatus tone="info" data-testid="upload-check-note">
              {checkNote}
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
                    // A stored file was presigned for the old spot: a new spot uploads again.
                    setStored(null);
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
                    onChange={(event) => {
                      setBranchId(event.target.value ? Number(event.target.value) : null);
                      setStored(null);
                    }}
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

          <div data-testid="upload-answers" data-spot-check={spotCheck}>
            <MediaAnswersFields
              answers={answers}
              onChange={setAnswers}
              errors={errors}
              canClearRights={access.clear_rights}
              savedOwner={replacing ? answersFromPhoto(replacing).owner : undefined}
              disabled={busy}
              warnings={conflictWarnings(conflicts, answers)}
              hideSite={siteDecided}
              altPrefilled={Boolean(presetAnswers?.altText) && !replacing}
            />
          </div>

          {blocked && (
            <InlineStatus tone="warning" data-testid="upload-slot-conflict">
              <p className="font-semibold">This photo can't be used here ({spotLabel}).</p>
              {tobaccoRefused ? (
                <p>{TOBACCO_REFUSAL}</p>
              ) : (
                <p>
                  See the note under the answer above. Change the answer if it's wrong, choose a
                  different photo, or save this one to Photos only for somewhere else.
                </p>
              )}
            </InlineStatus>
          )}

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
