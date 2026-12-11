import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type RefObject,
} from "react";
import { ImageOff, ImagePlus, TriangleAlert, X } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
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
  type AnswerErrors,
  type PhotoAnswers,
} from "../lib/mediaAnswers";
import {
  isFinished,
  type UploadAnswers,
  type UploadQueue,
  type UploadTarget,
} from "../lib/uploadQueue";
import type {
  LibraryPhoto,
  MediaLibraryAccess,
  MediaSlotConflict,
  MediaUploadCheckInput,
} from "../types/admin";
import { Button, Dialog, Field, IconButton, InlineStatus, OptionList, Select } from "../ui";
import { cx } from "../ui/cx";
import { MediaAnswersFields } from "./MediaAnswersFields";

export const PHOTO_CHANGED_MESSAGE =
  "You chose a different photo while the answers were checked, so nothing was finished. Check the answers, then press Upload again.";
/** How long Upload's last check of the answers may take before it counts as "no answer". */
export const SUBMIT_CHECK_TIMEOUT_MS = 15_000;
export const DESTINATION_CHANGED_MESSAGE =
  "You changed where the photo goes while the answers were checked, so nothing was finished. Check the answers, then press Upload again.";
export const CHECK_FAILED_NOTE =
  "We couldn't check these answers against this spot just now. They're checked again when you upload.";

/** The spot a photo is for, already known (a PhotoPicker's slot). */
export interface UploadPresetSlot {
  key: string;
  label: string;
  branchId?: number | null;
  brandId?: number | null;
  brandCategoryId?: number | null;
}

/**
 * What a screen asks for when staff add photos (slice M-Q1). The upload tray owns the uploads;
 * this says where they go and how the questions start.
 */
export interface UploadRequest {
  access: MediaLibraryAccess;
  /** A photo to replace (the same flow, keeping the photo and everywhere it's used). */
  replacing?: LibraryPhoto | null;
  /** The spot the photo is for (a PhotoPicker's slot): "Where will this photo go?" is skipped. */
  presetSlot?: UploadPresetSlot;
  /** Answers filled in up front (the slot's site, a description from the record). */
  presetAnswers?: Partial<PhotoAnswers>;
  /** The spot decides the website, so the site question isn't asked (slice M-Q0). */
  siteDecided?: boolean;
  /** Several photos at once (the Photos screen); otherwise one. */
  multiple?: boolean;
  /** What the photos are for, for the tray's notes ("Rewards item photo"). */
  label?: string;
  /** The answers are in and the dialog is closing (a picker closes itself and waits). */
  onAnswered?: (batchId: string) => void;
  /** Closed with photos still waiting for answers ("Answer later"): the tray asks for them. */
  onAnswerLater?: (batchId: string) => void;
  /** Where keyboard focus goes when the questions close (the photo field's button). */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** Where a request's photos go, when that's known before the dialog opens. */
export function targetFor(request: UploadRequest): UploadTarget | null {
  if (request.replacing) return { purpose: "replace", mediaAssetId: request.replacing.id };
  if (request.presetSlot) {
    return {
      purpose: "create",
      slot: request.presetSlot.key,
      branchId: request.presetSlot.branchId ?? null,
      brandId: request.presetSlot.brandId ?? null,
      brandCategoryId: request.presetSlot.brandCategoryId ?? null,
    };
  }
  if (request.access.manage_library) return { purpose: "create" };
  return null;
}

export interface MediaUploadDialogProps {
  api: AdminApiClient;
  queue: UploadQueue;
  batchId: string;
  request: UploadRequest;
  open: boolean;
  /** Closing never stops the photos: they keep uploading, and the tray asks for the answers. */
  onClose: () => void;
  /** How long the spot check waits for answers to stop changing. */
  checkDelayMs?: number;
}

/** One set of answers to check against the spot, as text, so the same answers are asked once. */
function checkKeyOf(input: MediaUploadCheckInput | null): string {
  return input ? JSON.stringify(input) : "";
}

/**
 * Add photos, or replace one (slice M-Q1). Photos start uploading the moment they're chosen, in
 * the upload tray at the bottom of the screen, while staff answer the plain questions once for all
 * of them (a photo can have its own answers). "Upload" hands the answers to the tray and closes;
 * the tray shows each photo until it's ready. Closing without answering keeps the photos in the
 * tray, which asks for the answers. The answers are checked against the photo's spot as they're
 * given (slice M-Q0).
 */
export function MediaUploadDialog({
  api,
  queue,
  batchId,
  request,
  open,
  onClose,
  checkDelayMs = 300,
}: MediaUploadDialogProps) {
  const { access, replacing = null, presetSlot, presetAnswers, siteDecided = false } = request;
  const multiple = Boolean(request.multiple) && !replacing;
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  // This batch's photos still waiting for answers (a finished or stopped one isn't asked about).
  const items = snapshot.items.filter(
    (item) => item.batchId === batchId && !item.answered && !isFinished(item.status),
  );
  const startingAnswers = useMemo<PhotoAnswers>(
    () => (replacing ? answersFromPhoto(replacing) : { ...EMPTY_ANSWERS, ...presetAnswers }),
    // Read once per dialog (it's keyed per opening): a parent re-render never resets the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [answers, setAnswers] = useState<PhotoAnswers>(startingAnswers);
  // A photo with its own answers ("Different answers"), keyed by the tray's photo key.
  const [overrides, setOverrides] = useState<Record<string, PhotoAnswers>>({});
  // Which answers the form shows: the shared ones, or one photo's own.
  const [editing, setEditing] = useState<string>("batch");
  const [errors, setErrors] = useState<AnswerErrors>({});
  const [fileError, setFileError] = useState<string | null>(null);
  // A batch opened again (from the tray) starts from the spot it already has, so its stored
  // photos aren't sent again for a blank one.
  const storedTarget = queue.getSnapshot().batches[batchId]?.target ?? null;
  const [slotKey, setSlotKey] = useState(() =>
    storedTarget?.slot
      ? storedTarget.slot
      : access.upload_slots.length === 1
        ? access.upload_slots[0]!.key
        : "",
  );
  const [branchId, setBranchId] = useState<number | null>(() => {
    if (storedTarget?.slot) return storedTarget.branchId ?? null;
    const only = access.upload_slots.length === 1 ? access.upload_slots[0]! : null;
    return only?.branches?.length === 1 ? only.branches[0]!.id : null;
  });
  const [slotError, setSlotError] = useState<string | null>(null);
  // What the spot check said, by the answers it was about: never shown over newer answers.
  const [checked, setChecked] = useState<Record<string, MediaSlotConflict[] | "failed">>({});
  const [submitting, setSubmitting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewFailed, setPreviewFailed] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submitRef = useRef<AbortController | null>(null);
  // Bumped each time photos are chosen: answers checked for other photos are never handed on.
  const choiceRef = useRef(0);
  // The photos the next choice replaces ("Choose a different photo" with several photos).
  const replaceRef = useRef<string[]>([]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      submitRef.current?.abort();
    };
  }, []);

  const needsSlot = !access.manage_library && !replacing && !presetSlot;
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
      : needsSlot && slot && !(slot.branches && branchId === null)
        ? { slot: slot.key, branchId: slot.branches ? branchId : null }
        : null;

  // Staff choosing a spot: the tray waits for it (an upload is fixed to its spot when it starts).
  const chosenTarget: UploadTarget | null = needsSlot
    ? slot && !(slot.branches && branchId === null)
      ? { purpose: "create", slot: slot.key, branchId: slot.branches ? branchId : null }
      : null
    : null;
  const chosenTargetKey = JSON.stringify(chosenTarget);
  // Where the photos go, as it is now (read after the last check, which takes a moment).
  const destinationKey = JSON.stringify(checkTarget);
  const destinationRef = useRef(destinationKey);
  destinationRef.current = destinationKey;
  useEffect(() => {
    if (needsSlot) queue.setBatchTarget(batchId, chosenTarget);
    // chosenTargetKey is chosenTarget as text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsSlot, chosenTargetKey, queue, batchId]);

  // A photo taken off the list loses its own answers; the form goes back to the shared ones.
  const itemKeys = items.map((item) => item.key).join(",");
  useEffect(() => {
    if (editing !== "batch" && !items.some((item) => item.key === editing)) {
      // The one photo left has its own answers: those are the ones to show (and edit).
      const left = items.length === 1 && overrides[items[0]!.key] ? items[0]!.key : "batch";
      setEditing(left);
    }
    // itemKeys names the photos on the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKeys, editing]);

  const answersFor = (key: string): PhotoAnswers => overrides[key] ?? answers;
  const shown: PhotoAnswers = editing === "batch" ? answers : (overrides[editing] ?? answers);
  const setShown = (next: PhotoAnswers) => {
    if (editing === "batch") setAnswers(next);
    else setOverrides((current) => ({ ...current, [editing]: next }));
  };
  const checkInputFor = (set: PhotoAnswers): MediaUploadCheckInput | null =>
    checkTarget
      ? { ...checkTarget, answers: checkAttributesFromAnswers(set, access.clear_rights) }
      : null;

  // Every set of answers in use (the shared ones if any photo uses them, and each photo's own).
  const usesShared = items.length === 0 || items.some((item) => !overrides[item.key]);
  const sets: PhotoAnswers[] = [
    ...(usesShared ? [answers] : []),
    ...items.flatMap((item) => (overrides[item.key] ? [overrides[item.key]!] : [])),
  ];
  const neededInputs = new Map<string, MediaUploadCheckInput>();
  for (const set of sets) {
    const input = checkInputFor(set);
    if (input) neededInputs.set(checkKeyOf(input), input);
  }
  const neededKey = [...neededInputs.keys()].sort().join("\n");
  const shownKey = checkKeyOf(checkInputFor(shown));

  // Each change of answer is checked once typing and tapping settle. Answers already checked
  // aren't asked about again, and an answer about older answers is filed under those answers.
  useEffect(() => {
    if (!open || submitting) return;
    const missing = [...neededInputs.entries()].filter(
      ([key]) => !(key in checked) || checked[key] === "failed",
    );
    if (missing.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      for (const [key, input] of missing) {
        api
          .checkMediaUpload(input, controller.signal)
          .then((answer) => {
            if (controller.signal.aborted || !mountedRef.current) return;
            setChecked((current) => ({ ...current, [key]: answer.conflicts }));
          })
          .catch(() => {
            if (controller.signal.aborted || !mountedRef.current) return;
            // No answer is not a "no": nothing stays locked, and finalize checks again.
            setChecked((current) => ({ ...current, [key]: "failed" }));
          });
      }
    }, checkDelayMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // neededKey is neededInputs as text; `checked` only decides what's missing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, submitting, neededKey, checkDelayMs, api]);

  const conflictsOf = (key: string): MediaSlotConflict[] => {
    const result = checked[key];
    return Array.isArray(result) ? result : [];
  };
  const shownConflicts = conflictsOf(shownKey);
  // A photo that only waits for approval (`hold`, slice M-Rights) is warned about, not refused.
  const refusing = (conflicts: MediaSlotConflict[]) => conflicts.some((c) => !c.hold);
  const itemBlocked = (key: string) =>
    refusing(conflictsOf(checkKeyOf(checkInputFor(answersFor(key)))));
  // Blocked by the answers photos actually use (with no photo yet, by the answers on screen).
  const blocked =
    checkTarget !== null &&
    (items.length === 0 ? refusing(shownConflicts) : items.some((item) => itemBlocked(item.key)));
  const checkFailed = [...neededInputs.keys()].some((key) => checked[key] === "failed");
  const allChecked = [...neededInputs.keys()].every((key) => Array.isArray(checked[key]));
  const spotCheck = neededInputs.size === 0 ? "none" : allChecked ? "done" : "pending";
  // Tobacco can't be saved anywhere, so "Save to Photos only" couldn't help: it isn't offered.
  const tobaccoRefused = sets.some((set) => set.tobacco === "yes");
  const spotLabel = presetSlot?.label ?? slot?.label ?? "this spot";

  function choose(files: File[]) {
    if (files.length === 0) return;
    choiceRef.current += 1;
    const picked = multiple ? files : files.slice(0, 1);
    // One photo: a new choice that can be used takes the old one's place (it's stopped and
    // taken off); one that can't leaves the old one as it was. Several: "Choose a different
    // photo" replaces only the photos that can't go here.
    const usable = picked.some((file) => !("error" in checkPhotoFile(file)));
    const replacing = replaceRef.current;
    replaceRef.current = [];
    if (usable) {
      // One photo: everything of this batch not already with the server goes, including a
      // failed or stopped earlier choice the tray still lists (it could be retried into a second
      // replacement otherwise).
      const gone = multiple
        ? replacing
        : queue
            .getSnapshot()
            .items.filter(
              (item) =>
                item.batchId === batchId &&
                item.status !== "finishing" &&
                item.status !== "processing" &&
                item.status !== "ready",
            )
            .map((item) => item.key);
      gone.forEach((key) => removeItem(key));
    }
    const { errors: problems } = queue.addFiles(batchId, picked);
    setFileError(problems.length > 0 ? problems.join(" ") : null);
    setNotice(null);
  }

  function removeItem(key: string) {
    queue.remove(key);
    setOverrides((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    // Dropped photos are added, never in place of the ones that can't go here.
    replaceRef.current = [];
    choose(Array.from(event.dataTransfer.files ?? []));
  }

  /** Back to the shared answers; a photo whose own answers were never changed rejoins them. */
  function backToShared(key: string) {
    const own = overrides[key];
    if (own && JSON.stringify(own) === JSON.stringify(answers)) {
      setOverrides((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    setEditing("batch");
    setErrors({});
  }

  function editOwn(key: string) {
    setOverrides((current) => (current[key] ? current : { ...current, [key]: { ...answers } }));
    setEditing(key);
    setErrors({});
  }

  function shareAnswers(key: string) {
    setOverrides((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setEditing("batch");
    setErrors({});
  }

  /**
   * Hands the answers to the tray. `keepInPhotos` is the person's explicit "Save to Photos only"
   * when the answers mean the photos can't go in their spot.
   */
  async function submit(keepInPhotos = false) {
    if (submitRef.current) return;
    let missingSlot: string | null = null;
    if (needsSlot && !slot) missingSlot = "Choose where the photo will go.";
    else if (needsSlot && slot?.branches && branchId === null) missingSlot = "Choose the island.";
    setSlotError(missingSlot);
    const noPhoto = items.length === 0;
    if (noPhoto) {
      setFileError(multiple ? "Choose at least one photo first." : "Choose a photo first.");
    }
    // The answers on screen first, then the shared ones, then each photo's own.
    const order = [editing, "batch", ...items.map((item) => item.key)];
    for (const key of order) {
      if (key === "batch" && !usesShared) continue;
      if (key !== "batch" && !overrides[key]) continue;
      const found = answerErrors(key === "batch" ? answers : overrides[key]!);
      if (Object.keys(found).length > 0) {
        setEditing(key);
        setErrors(found);
        return;
      }
    }
    setErrors({});
    if (missingSlot || noPhoto) return;

    setNotice(null);
    const choice = choiceRef.current;
    const destination = destinationRef.current;
    // Ask once more before anything is finished, so an answer the last check hasn't seen yet
    // can't slip through. No answer from the check isn't a "no": finalize checks again.
    if (!keepInPhotos && neededInputs.size > 0) {
      const controller = new AbortController();
      submitRef.current = controller;
      setSubmitting(true);
      // Closing aborts everything; the time limit aborts only the checks.
      const checkController = new AbortController();
      controller.signal.addEventListener("abort", () => checkController.abort());
      const results = await Promise.all(
        [...neededInputs.entries()].map(async ([key, input]) => {
          // One check that never answers can't hold Upload: after a while it's "no answer",
          // like a failed one (finalize checks again).
          const timer = window.setTimeout(() => checkController.abort(), SUBMIT_CHECK_TIMEOUT_MS);
          try {
            const answer = await api.checkMediaUpload(input, checkController.signal);
            return [key, answer.conflicts] as const;
          } catch {
            return [key, null] as const;
          } finally {
            window.clearTimeout(timer);
          }
        }),
      );
      submitRef.current = null;
      if (controller.signal.aborted || !mountedRef.current) return;
      setSubmitting(false);
      // Photos were chosen while the answers were checked: nothing is finished, and the person
      // checks the answers against the photos now on screen. (A file that couldn't be used
      // already says why, so no second message then.)
      if (choiceRef.current !== choice) {
        const now = queue
          .getSnapshot()
          .items.filter(
            (item) => item.batchId === batchId && !item.answered && !isFinished(item.status),
          )
          .map((item) => item.key)
          .join(",");
        if (now !== items.map((item) => item.key).join(",")) setNotice(PHOTO_CHANGED_MESSAGE);
        return;
      }
      // Where the photos go changed (or was cleared) meanwhile: the answers were checked for
      // the old spot, so nothing is finished.
      if (destinationRef.current !== destination) {
        setNotice(DESTINATION_CHANGED_MESSAGE);
        return;
      }
      const next = { ...checked };
      for (const [key, conflicts] of results) if (conflicts) next[key] = conflicts;
      setChecked(next);
      // Only answers a photo still here uses can block (a removed photo's don't).
      const stillHere = new Set(
        queue
          .getSnapshot()
          .items.filter(
            (item) => item.batchId === batchId && !item.answered && !isFinished(item.status),
          )
          .map((item) => item.key),
      );
      const inUse = new Set(
        items
          .filter((item) => stillHere.has(item.key))
          .map((item) => checkKeyOf(checkInputFor(answersFor(item.key)))),
      );
      const conflicting = results.find(
        ([key, conflicts]) => conflicts && refusing(conflicts) && inUse.has(key),
      );
      if (conflicting) {
        // Show the answers that can't go here.
        const key =
          usesShared && checkKeyOf(checkInputFor(answers)) === conflicting[0]
            ? "batch"
            : (items.find(
                (item) =>
                  overrides[item.key] &&
                  checkKeyOf(checkInputFor(overrides[item.key]!)) === conflicting[0],
              )?.key ?? editing);
        setEditing(key);
        return;
      }
    }

    // The photos still waiting in this batch now (one may have been stopped or removed in the
    // tray meanwhile): a batch with none left is never marked answered.
    const still = new Set(
      queue
        .getSnapshot()
        .items.filter(
          (item) => item.batchId === batchId && !item.answered && !isFinished(item.status),
        )
        .map((item) => item.key),
    );
    const handing = items.filter((item) => still.has(item.key));
    if (handing.length === 0) {
      setFileError(multiple ? "Choose at least one photo first." : "Choose a photo first.");
      return;
    }
    const handed: Record<string, UploadAnswers> = {};
    for (const item of handing) {
      const set = answersFor(item.key);
      handed[item.key] = {
        attributes: replacing
          ? changedAttributes(replacing, set, access.clear_rights)
          : attributesFromAnswers(set, access.clear_rights),
        // "Save to Photos only" is for the photos that can't go here; the rest go as answered.
        keepInPhotos: keepInPhotos && (checkTarget === null || itemBlocked(item.key)),
      };
    }
    queue.answer(batchId, handed);
    request.onAnswered?.(batchId);
    onClose();
  }

  function close() {
    submitRef.current?.abort();
    submitRef.current = null;
    setSubmitting(false);
    if (items.length > 0) request.onAnswerLater?.(batchId);
    onClose();
  }

  const title = replacing ? "Replace photo" : multiple ? "Add photos" : "Add a photo";
  const uploadLabel = replacing
    ? "Replace photo"
    : items.length > 1
      ? `Upload ${items.length} photos`
      : "Upload photo";
  const editingItem = editing === "batch" ? null : (items.find((i) => i.key === editing) ?? null);
  const shared = multiple && items.length > 1 && editing === "batch";
  // The scope line shows with several photos, or with one left that has its own answers.
  const showScope = multiple && (items.length > 1 || editing !== "batch");

  const footer = (
    <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button variant="secondary" onClick={close} fullWidthOnMobile data-testid="upload-later">
        {items.length > 0 ? "Answer later" : "Cancel"}
      </Button>
      {blocked ? (
        <>
          {!tobaccoRefused && (
            <Button
              variant="secondary"
              onClick={() => void submit(true)}
              data-testid="upload-keep-in-photos"
              fullWidthOnMobile
            >
              Save to Photos only (can't go here)
            </Button>
          )}
          <Button
            variant="primary"
            onClick={() => {
              // The photos that can't go here are the ones a new choice replaces.
              replaceRef.current = items
                .filter((item) => itemBlocked(item.key))
                .map((item) => item.key);
              inputRef.current?.click();
            }}
            data-testid="upload-choose-different"
            fullWidthOnMobile
          >
            Choose a different photo
          </Button>
        </>
      ) : (
        <Button
          type="submit"
          variant="primary"
          loading={submitting}
          loadingLabel="Checking…"
          fullWidthOnMobile
          data-testid="upload-submit"
        >
          {uploadLabel}
        </Button>
      )}
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={close}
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
      onSubmit={blocked ? undefined : () => void submit()}
      footer={footer}
      returnFocusRef={request.returnFocusRef}
      data-testid="media-upload-dialog"
    >
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        data-testid="photo-drop-zone"
        className={cx(
          "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-5 text-center",
          dragging ? "border-neutral-900 bg-neutral-50" : "border-neutral-300",
        )}
      >
        {items.length === 0 && (
          <ImagePlus className="h-8 w-8 text-neutral-400" aria-hidden="true" />
        )}
        {items.length === 0 && (
          <p className="hidden text-[15px] text-neutral-700 sm:block">
            {multiple ? "Drag photos here, or choose them." : "Drag a photo here, or choose one."}
          </p>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          multiple={multiple}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="photo-file-input"
          onChange={(event) => {
            choose(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <Button
          variant="secondary"
          icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
          onClick={() => {
            replaceRef.current = [];
            inputRef.current?.click();
          }}
        >
          {multiple
            ? items.length > 0
              ? "Add more photos"
              : "Choose photos"
            : items.length > 0
              ? "Choose a different photo"
              : "Choose a photo"}
        </Button>
        <p className="text-sm text-neutral-600">
          JPG, PNG, WebP or iPhone (HEIC), up to 25 MB each.
        </p>
        {fileError && (
          <p role="alert" className="text-sm font-medium text-red-700">
            {fileError}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <div className="space-y-2">
          <p className="text-[15px] text-neutral-700" data-testid="upload-sending-note">
            {items.length === 1
              ? "Your photo is uploading in the box at the bottom of the screen."
              : `Your ${items.length} photos are uploading in the box at the bottom of the screen.`}{" "}
            Answer the questions, and they're finished there. You can also close this and answer
            later.
          </p>
          <ul
            className={cx(
              "grid gap-2",
              items.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3",
            )}
            aria-label={items.length === 1 ? "The photo you chose" : "The photos you chose"}
            data-testid="upload-photos"
          >
            {items.map((item) => {
              const own = Boolean(overrides[item.key]);
              const warn = checkTarget !== null && itemBlocked(item.key);
              return (
                <li
                  key={item.key}
                  data-testid="upload-photo"
                  className={cx(
                    "min-w-0 overflow-hidden rounded-lg border bg-white",
                    editing === item.key
                      ? "border-neutral-900 ring-2 ring-neutral-900"
                      : "border-hairline",
                  )}
                >
                  <div className="relative">
                    {item.previewUrl && !previewFailed[item.key] ? (
                      <img
                        src={item.previewUrl}
                        alt=""
                        className={cx(
                          "w-full bg-neutral-100 object-contain",
                          items.length === 1 ? "max-h-48" : "aspect-[4/3] object-cover",
                        )}
                        // iPhone (HEIC) photos only preview in Safari; elsewhere, say so.
                        onError={() =>
                          setPreviewFailed((current) => ({ ...current, [item.key]: true }))
                        }
                      />
                    ) : (
                      <span className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 bg-neutral-100 px-2 text-center text-sm text-neutral-600">
                        <ImageOff className="h-6 w-6" aria-hidden="true" />
                        Preview will appear after upload.
                      </span>
                    )}
                    <IconButton
                      label={`Take off ${item.name}`}
                      icon={<X className="h-4 w-4" aria-hidden="true" />}
                      variant="secondary"
                      className="absolute right-1 top-1 bg-white/90"
                      onClick={() => removeItem(item.key)}
                    />
                  </div>
                  <div className="space-y-1.5 p-2">
                    <p className="break-words text-sm text-neutral-800">
                      {item.name} ({(item.size / 1_048_576).toFixed(1)} MB)
                    </p>
                    {warn && (
                      <p className="flex gap-1 text-sm font-medium text-amber-900">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        Can't go here with these answers.
                      </p>
                    )}
                    {multiple && items.length > 1 && (
                      <Button
                        variant={own ? "primary" : "secondary"}

                        onClick={() =>
                          editing === item.key ? backToShared(item.key) : editOwn(item.key)
                        }
                        aria-pressed={editing === item.key}
                        disabled={submitting}
                        data-testid="upload-photo-own"
                      >
                        {own ? "Own answers" : "Different answers"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {notice && <InlineStatus tone="info">{notice}</InlineStatus>}

      {checkFailed && (
        <InlineStatus tone="info" data-testid="upload-check-note">
          {CHECK_FAILED_NOTE}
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

      {showScope && (
        <div className="flex flex-wrap items-center gap-2" data-testid="upload-answers-scope">
          <p className="min-w-0 flex-1 basis-48 text-[15px] font-semibold text-neutral-900">
            {editingItem
              ? `Answers for ${editingItem.name} only`
              : `These answers apply to all ${items.length} photos`}
          </p>
          {editingItem && (
            <Button
              variant="secondary"
              onClick={() => shareAnswers(editingItem.key)}
              disabled={submitting}
            >
              Use the shared answers
            </Button>
          )}
        </div>
      )}

      <div data-testid="upload-answers" data-spot-check={spotCheck} data-editing={editing}>
        <MediaAnswersFields
          // A fresh set of fields for each photo's answers, so their own state never mixes.
          key={editing}
          answers={shown}
          onChange={setShown}
          errors={errors}
          canClearRights={access.clear_rights}
          savedOwner={replacing ? answersFromPhoto(replacing).owner : undefined}
          disabled={submitting}
          warnings={conflictWarnings(shownConflicts, shown)}
          hideSite={siteDecided}
          altPrefilled={Boolean(presetAnswers?.altText) && !replacing}
          {...(shared
            ? {
                altLabel: "What's in these photos?",
                altHelp:
                  "This becomes each photo's description. Give one photo its own with “Different answers”.",
              }
            : {})}
        />
      </div>

      {blocked && (
        <InlineStatus tone="warning" data-testid="upload-slot-conflict">
          <p className="font-semibold">
            {items.length > 1
              ? `Some of these photos can't be used here (${spotLabel}).`
              : `This photo can't be used here (${spotLabel}).`}
          </p>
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

      {Object.keys(errors).length > 0 && (
        <p className="text-sm font-medium text-red-700" role="alert">
          Some answers need fixing. Check the questions marked in red.
        </p>
      )}
    </Dialog>
  );
}
