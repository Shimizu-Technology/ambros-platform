import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  ImageOff,
  ImagePlus,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type { PhotoAnswers } from "../lib/mediaAnswers";
import type { PhotoHoldReason } from "../lib/photoSaveHold";
import { isFinished, type UploadItem } from "../lib/uploadQueue";
import type {
  MediaLibraryAccess,
  MediaSlotKey,
  PhotoPickerOption,
  PhotoPickerQuery,
  PhotoPickerResponse,
} from "../types/admin";
import { ApiErrorMessage, Badge, Button, ChoiceTile, Dialog, InlineStatus } from "../ui";
import { FocalPointArea } from "./FocalPointArea";
import { useUploadItem, useUploadQueue, useUploadSnapshot } from "./UploadQueueProvider";

/**
 * Where the photo is for, so the upload dialog can fill in the site question and skip it (slice
 * M-Q0). Every spot decides the website except a 21+ event, which can be on either site. An
 * all-ages event is on Ambros: its photos must be open-page safe, which Current Guam photos aren't.
 */
const CURRENT_GUAM_SLOTS: ReadonlySet<MediaSlotKey> = new Set(["promotion_hero", "reward_item"]);
const EITHER_SITE_SLOTS: ReadonlySet<MediaSlotKey> = new Set(["event_21"]);

function uploadPresetFor(
  slot: MediaSlotKey,
  altHint?: string | null,
): { answers: Partial<PhotoAnswers>; siteDecided: boolean } {
  const answers: Partial<PhotoAnswers> = {};
  const alt = altHint?.trim();
  if (alt) answers.altText = alt;
  if (EITHER_SITE_SLOTS.has(slot)) return { answers, siteDecided: false };
  answers.site = CURRENT_GUAM_SLOTS.has(slot) ? "current" : "ambros";
  return { answers, siteDecided: true };
}

/** How long a new photo's check against the spot may take before it offers "Check again". */
export const NEW_PHOTO_CHECK_TIMEOUT_MS = 15_000;

/** The answer, or a rejection once `ms` have gone by. */
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** What went wrong with a new photo, and what can be done about it, in plain words. */
function newPhotoFailureText(item: UploadItem): string {
  const why = item.message ? `: ${item.message}` : ".";
  if (item.status === "conflict") {
    return `Your new photo can't go here${why} You can save it to Photos only from the uploads box at the bottom of the screen.`;
  }
  if (item.status === "unknown") {
    return "We couldn't check your new photo. Retry it in the uploads box at the bottom of the screen.";
  }
  if (item.retryable) {
    return `Your new photo didn't upload${why} Retry it in the uploads box at the bottom of the screen.`;
  }
  return `Your new photo couldn't be used${why} Choose another file.`;
}

/** The spot a photo is for, as text: a change of slot, island or brand is a different spot. */
function spotKey(slot: MediaSlotKey, target: PhotoPickerTarget): string {
  return [slot, target.branchId ?? "", target.brandId ?? "", target.brandCategoryId ?? ""].join(
    "|",
  );
}

/** "It shows alcohol." from the API's reasons, joined for one sentence. */
function reasonsText(reasons: string[]): string {
  return reasons.length > 0 ? reasons.join(" ") : "It doesn't fit this spot.";
}

/** The target a slot's rule reads: the island, or the brand and the kind the form chose. */
export interface PhotoPickerTarget {
  branchId?: number | null;
  brandId?: number | null;
  brandCategoryId?: number | null;
}

function query(slot: MediaSlotKey, target: PhotoPickerTarget, includeId?: number | null) {
  const q: PhotoPickerQuery = { slot, ...target };
  if (includeId) q.includeId = includeId;
  return q;
}

export interface PhotoPickerDialogProps extends PhotoPickerTarget {
  api: AdminApiClient;
  open: boolean;
  onClose: () => void;
  slot: MediaSlotKey;
  /** What the photo is for, as the dialog title says it ("Choose the team photo"). */
  label: string;
  /** The photo chosen now, marked in the grid. */
  value?: number | null;
  /** Photos that can't be chosen again here (already in the mosaic). */
  excludeIds?: ReadonlySet<number>;
  onPick: (photo: PhotoPickerOption) => void;
  /** Each list that loads, so the field learns what this person may do (set the focus point). */
  onLoaded?: (answer: PhotoPickerResponse) => void;
  /**
   * "Upload a new photo" was pressed (slice M-Q1): the field takes over at once, waits for the
   * photo and fills it in, and the picker closes, so the questions are the only sheet on screen.
   * Without it, the picker stays open and chooses the photo itself once it's ready.
   */
  onUploadStarted?: (batchId: string) => void;
  /** Where focus goes back on close (Safari never focuses a clicked button). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** How long search waits for typing to stop before asking the server. */
  searchDelayMs?: number;
  /**
   * A description to start a new upload from, made from the record ("Synthetic Lager logo").
   * Staff can change it; without one the description starts empty.
   */
  altHint?: string | null;
}

/**
 * Choose a photo for one slot (slice M3): a searchable grid of the photos that fit, a collapsed
 * list of the ones that don't with the plain reasons, and "Upload a new photo" with the slot
 * already set. The new photo uploads in the admin's upload tray (slice M-Q1). Once it's ready, a
 * photo that fits is chosen; one that doesn't stays in Photos and the picker (or its field) says
 * why.
 */
export function PhotoPickerDialog({
  api,
  open,
  onClose,
  slot,
  label,
  value = null,
  excludeIds,
  onPick,
  onLoaded,
  branchId = null,
  brandId = null,
  brandCategoryId = null,
  onUploadStarted,
  returnFocusRef,
  searchDelayMs = 250,
  altHint = null,
}: PhotoPickerDialogProps) {
  const [data, setData] = useState<PhotoPickerResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [search, setSearch] = useState("");
  const [showIneligible, setShowIneligible] = useState(false);
  const uploads = useUploadQueue();
  // A new photo this picker is waiting for (when no field took it over), and the session it
  // started in.
  const [pendingUpload, setPendingUpload] = useState<{
    batchId: string;
    session: number;
    spot: string;
  } | null>(null);
  const onUploadStartedRef = useRef(onUploadStarted);
  const uploadButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onUploadStartedRef.current = onUploadStarted;
    onCloseRef.current = onClose;
  });
  const pendingItem = useUploadItem(uploads?.queue, pendingUpload?.batchId ?? null);
  // A new photo that isn't used here: it didn't fit, or staff chose "Save to Photos only".
  const [uploadNote, setUploadNote] = useState<{
    alt: string;
    reasons: string[];
    keptInPhotos?: boolean;
  } | null>(null);
  const [checkingUpload, setCheckingUpload] = useState(false);
  // A new photo that's ready but whose check against this spot didn't get an answer.
  const [uncheckedUpload, setUncheckedUpload] = useState<{
    id: number;
    alt: string;
    uploadKey?: string;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLUListElement | null>(null);
  const ineligibleId = useId();
  const ticketRef = useRef(0);
  // One picker session: bumped when the dialog opens or closes and when a photo is chosen. An
  // upload belongs to the session it started in, so one finishing after the dialog closed, or
  // after another photo was chosen, never replaces that choice.
  const sessionRef = useRef(0);
  const searchTextRef = useRef("");
  const target = useMemo(
    () => ({ branchId, brandId, brandCategoryId }),
    [branchId, brandId, brandCategoryId],
  );
  const spotRef = useRef(spotKey(slot, target));
  useEffect(() => {
    spotRef.current = spotKey(slot, target);
  });

  async function load(includeId?: number | null) {
    const ticket = ++ticketRef.current;
    setLoadError(null);
    try {
      const q = searchTextRef.current.trim();
      const next = await api.getPhotoPicker({
        ...query(slot, target, includeId ?? value),
        ...(q ? { q } : {}),
      });
      if (ticket !== ticketRef.current) return null;
      setData(next);
      onLoaded?.(next);
      return next;
    } catch (error) {
      if (ticket !== ticketRef.current) return null;
      setLoadError(error);
      return null;
    }
  }

  // A fresh list each time the dialog opens (photos may have been added meanwhile).
  useEffect(() => {
    sessionRef.current += 1;
    // A check still out belongs to the session just ended: never leave its "Checking…" behind,
    // and the photo it was checking goes back to the tray.
    setCheckingUpload(false);
    setPendingUpload(null);
    releaseClaim();
    if (!open) {
      ticketRef.current += 1;
      return;
    }
    setData(null);
    setSearch("");
    searchTextRef.current = "";
    setShowIneligible(false);
    setUploadNote(null);
    setUncheckedUpload(null);
    void load();
    // Loads once per opening, for the slot and target it opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, slot, target]);

  // Search asks the server once typing stops, so a match outside the first page is found too.
  // A slower answer for older words is dropped by the load ticket.
  useEffect(() => {
    if (!open || search === searchTextRef.current) return;
    const timer = window.setTimeout(() => {
      searchTextRef.current = search;
      void load();
    }, searchDelayMs);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, open, searchDelayMs]);

  const eligible = (data?.options ?? []).filter(
    (option) => option.eligible && !excludeIds?.has(option.id),
  );
  const ineligible = (data?.options ?? []).filter((option) => !option.eligible);
  const searching = search.trim() !== "";

  const uploadPreset = uploadPresetFor(slot, altHint);
  const uploadAccess: MediaLibraryAccess = {
    view_library: false,
    manage_library: data?.access.manage_library ?? false,
    clear_rights: data?.access.clear_rights ?? false,
    can_upload: true,
    upload_slots: [],
    places: [],
  };

  // The new photo this picker took from the tray while checking it: given back to the tray
  // (to offer in Photos) if the picker closes, moves on or turns it down.
  const claimedRef = useRef<string | null>(null);
  function releaseClaim() {
    const key = claimedRef.current;
    claimedRef.current = null;
    if (key) uploads?.queue.unclaim(key);
  }
  useEffect(
    () => () => releaseClaim(),
    // On unmount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function choose(option: PhotoPickerOption) {
    sessionRef.current += 1;
    setCheckingUpload(false);
    setPendingUpload(null);
    releaseClaim();
    onPick(option);
  }

  /** Checks a new photo against this spot: chosen if it fits, explained if not. */
  async function checkUpload(id: number, alt: string, uploadKey?: string) {
    const session = sessionRef.current;
    if (uploadKey) claimedRef.current = uploadKey;
    setCheckingUpload(true);
    setUncheckedUpload(null);
    // A check that never answers becomes "Check again" (the same limit as the field's).
    const next = await withDeadline(load(id), NEW_PHOTO_CHECK_TIMEOUT_MS).catch(() => null);
    // The picker closed or moved on meanwhile: the session change already gave the photo back.
    if (session !== sessionRef.current) return;
    setCheckingUpload(false);
    if (!next) {
      // No answer is not a "no": keep the photo so the check can run again (the tray offers
      // it in Photos meanwhile).
      setUncheckedUpload({ id, alt, uploadKey });
      releaseClaim();
      return;
    }
    const option = next.options.find((o) => o.id === id) ?? null;
    if (option?.eligible) {
      // Taken: it stays "added to the form".
      claimedRef.current = null;
      if (uploadKey) uploads?.queue.claim(uploadKey);
      choose(option);
      return;
    }
    setUploadNote({ alt, reasons: option?.reasons ?? [] });
    // Not used here: the tray offers it in Photos.
    releaseClaim();
  }

  /** Opens the upload questions for this slot; the photo uploads in the tray. */
  function startUpload() {
    if (!uploads) return;
    setUploadNote(null);
    setUncheckedUpload(null);
    const session = sessionRef.current;
    // The spot the photo is for, as it is now: a photo finishing after the spot changed isn't
    // put in the new one.
    const spot = spotKey(slot, target);
    let batchId = "";
    const handOff = onUploadStartedRef.current;
    batchId = uploads.openUploader({
      access: uploadAccess,
      presetSlot: { key: slot, label: data?.label ?? label, branchId, brandId, brandCategoryId },
      presetAnswers: uploadPreset.answers,
      siteDecided: uploadPreset.siteDecided,
      multiple: false,
      label: data?.label ?? label,
      onAnswered: handOff
        ? undefined
        : () => {
            if (session === sessionRef.current) setPendingUpload({ batchId, session, spot });
          },
      // Answering later: the picker steps aside so the tray at the bottom can be reached.
      onAnswerLater: handOff ? undefined : () => onCloseRef.current(),
      // Keyboard focus goes back to the field's button when the questions close, or to this
      // picker's own Upload button when the picker stays open (the mosaic).
      returnFocusRef: handOff ? returnFocusRef : uploadButtonRef,
    });
    // The field takes over now; the picker closes and the questions are the only sheet.
    handOff?.(batchId);
  }

  // Waiting here for the new photo (no field took it over): once it's ready, it's checked against
  // this spot and chosen if it fits. One that finishes after the picker closed, or after another
  // photo was chosen, is left in Photos for the tray to offer.
  useEffect(() => {
    if (!uploads || !pendingUpload) return undefined;
    const { batchId, session, spot } = pendingUpload;
    return uploads.queue.watch(batchId, (item, photo) => {
      // The picker closed, another photo was chosen, or the spot changed meanwhile.
      if (session !== sessionRef.current || spot !== spotRef.current) return false;
      setPendingUpload(null);
      // Staff chose "Save to Photos only": never put it here, even if it would fit now (and the
      // tray offers it in Photos).
      if (item.keepInPhotos) {
        setUploadNote({ alt: photo.alt_text, reasons: [], keptInPhotos: true });
        return false;
      }
      void checkUpload(photo.id, photo.alt_text, item.key);
      return true;
    });
    // checkUpload reads the latest list through refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads, pendingUpload]);

  // Arrow keys move between photos in the grid, like a list; Enter or Space chooses one.
  function onGridKey(event: KeyboardEvent<HTMLUListElement>) {
    const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const buttons = Array.from(
      gridRef.current?.querySelectorAll<HTMLButtonElement>("button[data-photo-id]") ?? [],
    );
    const index = buttons.findIndex((button) => button === document.activeElement);
    if (index < 0 || buttons.length === 0) return;
    event.preventDefault();
    // Columns as laid out now, from the first row's positions (1 when it can't tell).
    const top = buttons[0]!.offsetTop;
    const columns = Math.max(1, buttons.filter((button) => button.offsetTop === top).length);
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: columns,
      ArrowUp: -columns,
    };
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : Math.min(buttons.length - 1, Math.max(0, index + step[event.key]!));
    buttons[next]!.focus();
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={`Choose ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
        description={data?.label ? `Photos that fit ${data.label.toLowerCase()} spots.` : undefined}
        initialFocusRef={searchRef}
        returnFocusRef={returnFocusRef}
        data-testid="photo-picker-dialog"
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} fullWidthOnMobile>
              Cancel
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1 space-y-1.5">
            <span className="block text-sm font-semibold text-neutral-800">Search photos</span>
            <span className="relative block">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="What's in the photo"
                data-testid="photo-picker-search"
                className="min-h-11 w-full rounded-lg border border-neutral-300 bg-white pl-9 pr-3 text-base text-neutral-950 placeholder:text-neutral-400"
              />
            </span>
          </label>
          <Button
            ref={uploadButtonRef}
            variant="secondary"
            icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
            onClick={startUpload}
            disabled={!data || !uploads}
            fullWidthOnMobile
            data-testid="photo-picker-upload"
          >
            Upload a new photo
          </Button>
        </div>

        {pendingItem && !isFinished(pendingItem.status) && (
          <p
            className="text-[15px] text-neutral-600"
            role="status"
            data-testid="photo-picker-waiting-upload"
          >
            Your new photo is uploading. It's chosen here when it's ready.
          </p>
        )}
        {pendingItem &&
          (pendingItem.status === "failed" ||
            pendingItem.status === "conflict" ||
            pendingItem.status === "unknown") && (
            <InlineStatus tone="error" data-testid="photo-picker-upload-failed">
              {newPhotoFailureText(pendingItem)}
            </InlineStatus>
          )}
        {checkingUpload && (
          <p
            className="text-[15px] text-neutral-600"
            role="status"
            data-testid="photo-picker-checking-upload"
          >
            Checking your new photo…
          </p>
        )}
        {uncheckedUpload && (
          <InlineStatus
            tone="error"
            data-testid="photo-picker-upload-unchecked"
            action={
              <Button
                variant="secondary"
                onClick={() =>
                  void checkUpload(
                    uncheckedUpload.id,
                    uncheckedUpload.alt,
                    uncheckedUpload.uploadKey,
                  )
                }
              >
                Check again
              </Button>
            }
          >
            Your photo is ready, but we couldn't check whether it fits here. Check again.
          </InlineStatus>
        )}
        {uploadNote?.keptInPhotos && (
          <InlineStatus tone="info" data-testid="photo-picker-upload-note">
            <p className="font-semibold">Your photo is saved in Photos only.</p>
            <p>
              “{uploadNote.alt}” isn't used here, as you chose. Choose another photo, or upload a
              different one.
            </p>
          </InlineStatus>
        )}
        {uploadNote && !uploadNote.keptInPhotos && (
          <InlineStatus tone="warning" data-testid="photo-picker-upload-note">
            <p className="font-semibold">Your photo is ready, but it can't be used here.</p>
            <p>
              “{uploadNote.alt}”: {reasonsText(uploadNote.reasons)} It's saved in Photos for places
              it fits. Choose another photo, or upload a different one.
            </p>
          </InlineStatus>
        )}

        {loadError !== null && (
          <ApiErrorMessage
            error={loadError}
            fallback="We couldn't load the photos. Try again."
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            }
          />
        )}
        {!data && loadError === null && (
          <p className="text-[15px] text-neutral-600" role="status">
            Loading photos…
          </p>
        )}

        {data && (
          <>
            {eligible.length === 0 ? (
              <p className="rounded-lg border border-dashed border-neutral-300 p-4 text-[15px] text-neutral-700">
                {searching
                  ? "No photos that fit here match your search."
                  : "No photos fit here yet. Upload a new photo."}
              </p>
            ) : (
              <ul
                ref={gridRef}
                className="grid grid-cols-2 gap-3 sm:grid-cols-3"
                aria-label="Photos you can use here"
                data-testid="photo-picker-grid"
                onKeyDown={onGridKey}
              >
                {eligible.map((option) => {
                  const chosen = option.id === value;
                  return (
                    <li key={option.id} className="min-w-0">
                      <ChoiceTile
                        data-photo-id={option.id}
                        selected={chosen}
                        onClick={() => choose(option)}
                      >
                        {option.thumb_url ? (
                          <img
                            src={option.thumb_url}
                            alt=""
                            loading="lazy"
                            className="aspect-[4/3] w-full bg-neutral-100 object-cover"
                          />
                        ) : (
                          <span className="flex aspect-[4/3] w-full items-center justify-center bg-neutral-100 text-neutral-500">
                            <ImageOff className="h-6 w-6" aria-hidden="true" />
                          </span>
                        )}
                        <span className="line-clamp-2 break-words px-2 py-1.5 text-sm text-neutral-900">
                          {chosen && <span className="font-semibold">Chosen: </span>}
                          {option.alt_text}
                        </span>
                        {option.waiting_for_approval && (
                          <span className="mx-2 mb-2 self-start rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                            Waiting for approval
                          </span>
                        )}
                      </ChoiceTile>
                    </li>
                  );
                })}
              </ul>
            )}

            {ineligible.length > 0 && (
              <section className="space-y-2">
                <Button
                  variant="quiet"
                  aria-expanded={showIneligible}
                  aria-controls={ineligibleId}
                  onClick={() => setShowIneligible((shown) => !shown)}
                  icon={
                    showIneligible ? (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                >
                  Can't be used here ({ineligible.length})
                </Button>
                {showIneligible && (
                  <ul id={ineligibleId} className="space-y-2" data-testid="photo-picker-ineligible">
                    {ineligible.map((option) => (
                      <li
                        key={option.id}
                        className="flex items-start gap-3 rounded-lg border border-neutral-200 p-2"
                      >
                        {option.thumb_url ? (
                          <img
                            src={option.thumb_url}
                            alt=""
                            loading="lazy"
                            className="h-14 w-20 shrink-0 rounded-sm object-cover opacity-60 grayscale"
                          />
                        ) : (
                          <span className="h-14 w-20 shrink-0 rounded-sm bg-neutral-100" />
                        )}
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="block break-words font-medium text-neutral-900">
                            {option.alt_text}
                          </span>
                          <span className="block text-neutral-700">
                            {reasonsText(option.reasons)}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </Dialog>
    </>
  );
}

/** Slice M-Rights: a list row's photo isn't approved for the live site yet. */
export function PhotoWaitingBadge() {
  return (
    <span className="inline-flex" data-testid="photo-waiting-badge">
      <Badge tone="warning">Photo waiting for approval</Badge>
    </span>
  );
}

/**
 * Slice M-Rights: the record's photo isn't approved for the live site yet. Loud on purpose, so
 * nobody saves, sees a blank spot on the live site and thinks the admin is broken.
 */
function WaitingForApproval({ hiddenOnly, testId }: { hiddenOnly: boolean; testId: string }) {
  return (
    <div
      className="flex gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-[15px] text-amber-950"
      data-testid={`${testId}-waiting`}
    >
      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
      <div>
        <p className="font-semibold">Waiting for photo approval</p>
        <p>
          {hiddenOnly
            ? "The Owner or a marketing lead has to approve this photo first. Until then, keep this hidden: it can't show on the live site."
            : "The live site won't show this photo until the Owner or a marketing lead approves it."}
        </p>
      </div>
    </div>
  );
}

export interface PhotoPickerProps extends PhotoPickerTarget {
  api: AdminApiClient;
  slot: MediaSlotKey;
  /** The field's name ("Team photo"); the dialog says "Choose team photo". */
  label: string;
  value: number | null;
  onChange: (id: number | null, photo: PhotoPickerOption | null) => void;
  /** One line under the label (what the photo is for, or the rule). */
  help?: string;
  /** False when the spot must have a photo: no Remove. */
  allowNone?: boolean;
  /** What the field says with no photo ("No photo: the headline shows on paper"). */
  noneText?: string;
  /** Read only (staff who can only view the section): no buttons. */
  disabled?: boolean;
  /**
   * The saved photo as the section's own API returned it: shown when the picker can't be asked
   * (read only, or it failed), so view-only staff still see the photo.
   */
  fallback?: {
    id: number;
    alt_text: string;
    url: string | null;
    /** The server's verdict on the saved photo, when the section's API gives one. */
    eligible?: boolean;
    reasons?: string[];
    /** The live site won't show it until it's approved (slice M-Rights). */
    waiting_for_approval?: boolean;
  } | null;
  /**
   * True while a photo is being checked against a changed rule (or that check failed), so the
   * form can hold Save until it knows whether the photo still fits.
   */
  onCheckingChange?: (checking: boolean, reason?: PhotoHoldReason) => void;
  /**
   * Which record the form is editing (an event's id, or "new"). Islands and brands are told apart
   * by `branchId` and `brandId` already. A new record is never a rule change: only the slot or the
   * brand's kind changing under the same record and photo clears a photo that no longer fits.
   */
  recordKey?: string | number | null;
  /** For tests and the e2e harness: `${testId}`, `${testId}-choose`, … */
  testId?: string;
  /** A description to start a new upload from, made from the record (slice M-Q0). */
  altHint?: string | null;
}

/**
 * One photo field (slice M3): the chosen photo's thumbnail with Choose photo and Remove. Choosing
 * opens PhotoPickerDialog for the field's slot. Staff who manage the media library can click the
 * photo to set its focus point, which belongs to the photo, so it changes everywhere it's used.
 *
 * When the slot changes under a chosen photo (an event switched to or from 21+) and the photo
 * doesn't fit the new slot, the field clears it and says why.
 */
export function PhotoPicker({
  api,
  slot,
  label,
  value,
  onChange,
  help,
  allowNone = true,
  noneText = "No photo",
  disabled = false,
  fallback = null,
  recordKey = null,
  onCheckingChange,
  testId = "photo-picker",
  branchId = null,
  brandId = null,
  brandCategoryId = null,
  altHint = null,
}: PhotoPickerProps) {
  const labelId = useId();
  const helpId = useId();
  const chooseRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<PhotoPickerOption | null>(null);
  const [manage, setManage] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [cleared, setCleared] = useState<{ alt: string; reasons: string[] } | null>(null);
  const [focal, setFocal] = useState<string | null>(null);
  const [focalSaving, setFocalSaving] = useState(false);
  const [focalError, setFocalError] = useState<unknown>(null);
  const [focalSaved, setFocalSaved] = useState(false);
  // A check against a changed rule that hasn't answered yet (pending, or failed: "Check again").
  const [ruleCheck, setRuleCheck] = useState<"idle" | "checking" | "failed">("idle");
  const [recheck, setRecheck] = useState(0);
  const ruleCheckPendingRef = useRef(false);
  const ticketRef = useRef(0);
  // A new photo uploading for this field (slice M-Q1), and the value the field had when it
  // started: it's filled in only if that's still the value when the photo is ready.
  const uploads = useUploadQueue();
  const [pending, setPending] = useState<{
    batchId: string;
    valueAtStart: number | null;
    recordId: string;
    ruleKey: string;
  } | null>(null);
  const uploadSnapshot = useUploadSnapshot(uploads?.queue);
  const pendingItem = pending
    ? (uploadSnapshot.items.find((item) => item.batchId === pending.batchId) ?? null)
    : null;
  const pendingActive = pendingItem !== null && !isFinished(pendingItem.status);
  const [newPhotoNote, setNewPhotoNote] = useState<{
    alt: string;
    reasons: string[];
    keptInPhotos?: boolean;
  } | null>(null);
  const [newPhotoCheck, setNewPhotoCheck] = useState<
    | { state: "checking"; uploadKey?: string }
    | { state: "failed"; id: number; alt: string; uploadKey?: string }
    | null
  >(null);
  // Bumped whenever the field's photo changes another way: a new photo's late check never lands.
  const newPhotoTicketRef = useRef(0);
  // The new photo this field took from the tray while checking it (see releaseFieldClaim).
  const fieldClaimRef = useRef<string | null>(null);
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  });
  // The field as it is now, for work that finishes later (a new photo's check, its fill-in): an
  // answer about an older slot, rule or record never lands on this one.
  const latestRef = useRef({
    slot,
    target: { branchId, brandId, brandCategoryId },
    ruleKey: "",
    recordId: "",
  });
  // Leaving the form (it closes, another record opens) drops every answer still out, so an old
  // check can never clear the photo of the form that's open now.
  const onCheckingRef = useRef(onCheckingChange);
  useLayoutEffect(() => {
    onCheckingRef.current = onCheckingChange;
  });
  useEffect(
    () => () => {
      ticketRef.current += 1;
      focalTicketRef.current += 1;
      // A new photo's check that answers after the form closed never fills anything in, and the
      // photo goes back to the tray.
      newPhotoTicketRef.current += 1;
      releaseFieldClaim();
      // A form that closes mid-check doesn't stay blocked.
      onCheckingRef.current?.(false);
    },
    // On unmount only (the tray's context never changes while the field is on screen).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // Save waits while the photo is checked against a new rule, and while a new photo uploads.
  const holdReason: PhotoHoldReason | null =
    pendingActive && pendingItem && !pendingItem.answered
      ? "answers"
      : pendingActive
        ? "uploading"
        : ruleCheck !== "idle" || newPhotoCheck?.state === "checking"
          ? "checking"
          : null;
  const holdSave = holdReason !== null;
  // Told in the same commit as the change: the form's Save is let go in the render that shows the
  // new photo, never one frame later (a passive effect left Save held for a moment after the
  // photo filled in, which CI caught).
  useLayoutEffect(() => {
    if (holdReason) onCheckingRef.current?.(true, holdReason);
    else onCheckingRef.current?.(false);
  }, [holdSave, holdReason]);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const target = useMemo(
    () => ({ branchId, brandId, brandCategoryId }),
    [branchId, brandId, brandCategoryId],
  );
  // What the field last saw: the rule (slot and brand kind), the record and the photo. Only the
  // rule changing under the same record and photo may take a photo off; a different record or a
  // photo set from outside (Reset, another island) is shown as it is, with a warning if it no
  // longer fits.
  const ruleKey = `${slot}|${brandCategoryId ?? ""}`;
  const recordId = `${recordKey ?? ""}|${branchId ?? ""}|${brandId ?? ""}`;
  useEffect(() => {
    latestRef.current = { slot, target, ruleKey, recordId };
  });
  const seenRef = useRef<{ rule: string; record: string; value: number | null } | null>(null);
  // Bumped whenever the photo or record changes: a focus-point save for the old one never lands.
  const focalTicketRef = useRef(0);

  function resetFocal() {
    focalTicketRef.current += 1;
    setFocalSaving(false);
    setFocalError(null);
    setFocalSaved(false);
  }

  // The chosen photo's thumbnail and verdict for this slot, loaded when the field doesn't
  // already know it (a saved photo, another record, or the rule changed).
  useEffect(() => {
    const ticket = ++ticketRef.current;
    const prev = seenRef.current;
    seenRef.current = { rule: ruleKey, record: recordId, value };
    const recordChanged = prev !== null && prev.record !== recordId;
    const fromOutside = prev === null || recordChanged || prev.value !== value;
    if (fromOutside) {
      setCleared(null);
      resetFocal();
      ruleCheckPendingRef.current = false;
      // Another record (or a reset): a new photo meant for the old one isn't put on this one.
      if (prev !== null) dropPending();
    } else if (prev.rule !== ruleKey) {
      // The rule changed under this record and photo, even while an earlier lookup was still
      // out: the photo must be checked against the new rule before the form can trust it.
      ruleCheckPendingRef.current = true;
      // A new photo started under the old rule isn't put in under the new one (and Save stops
      // waiting for it); the tray offers it in Photos.
      dropPending();
    }
    const mustCheck = ruleCheckPendingRef.current && value !== null && !disabled;
    setRuleCheck(mustCheck ? "checking" : "idle");
    if (value === null) {
      ruleCheckPendingRef.current = false;
      setCurrent(null);
      setPreviewError(false);
      return;
    }
    if (current?.id === value && !mustCheck && !recordChanged) return;
    setPreviewError(false);
    // View-only staff never ask the picker (it's for people who manage the section): the field
    // shows the saved photo it was given, or says a photo is chosen.
    if (disabled) {
      setCurrent(null);
      return;
    }
    const clear = (alt: string, reasons: string[]) => {
      setCleared({ alt, reasons });
      setCurrent(null);
      ruleCheckPendingRef.current = false;
      setRuleCheck("idle");
      seenRef.current = { rule: ruleKey, record: recordId, value: null };
      onChangeRef.current(null, null);
    };
    void api
      .getPhotoPicker(query(slot, target, value))
      .then((answer) => {
        if (ticket !== ticketRef.current) return;
        setManage(answer.access.manage_library);
        const option = answer.options.find((o) => o.id === value) ?? null;
        if (mustCheck) {
          if (!option) {
            // The new rule's list doesn't even show this photo to this person: it can't stay.
            clear(current?.alt_text ?? "the photo", [
              `It can't be used for ${answer.label.toLowerCase()}.`,
            ]);
            return;
          }
          if (!option.eligible) {
            clear(option.alt_text, option.reasons);
            return;
          }
          ruleCheckPendingRef.current = false;
          setRuleCheck("idle");
        }
        setCurrent(option);
        setFocal(option?.focal_point ?? null);
        if (!option) setPreviewError(true);
      })
      .catch(() => {
        if (ticket !== ticketRef.current) return;
        // No answer is not a "no": the photo stays, and the form waits for a check that works.
        if (mustCheck) setRuleCheck("failed");
        setPreviewError(true);
      });
    // `current` is read to skip a load the field doesn't need; it never triggers one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, value, slot, ruleKey, recordId, target, disabled, recheck]);

  /** Forgets the new photo this field was waiting for (the tray still offers it in Photos). */
  function dropPending() {
    newPhotoTicketRef.current += 1;
    setPending(null);
    setNewPhotoCheck(null);
    setNewPhotoNote(null);
    releaseFieldClaim();
  }

  /** Gives the photo this field took from the tray back (to offer in Photos), if it holds one. */
  function releaseFieldClaim() {
    const key = fieldClaimRef.current;
    fieldClaimRef.current = null;
    if (key) uploads?.queue.unclaim(key);
  }

  // The new photo is ready: filled in if it fits and the field still holds what it did when the
  // upload started. Otherwise it stays in Photos and the tray says so.
  useEffect(() => {
    if (!uploads || !pending) return undefined;
    const { batchId, valueAtStart, recordId: startRecord, ruleKey: startRule } = pending;
    return uploads.queue.watch(batchId, (item, photo) => {
      // The field holds another photo, another record, or a different rule now (an event switched
      // from 21+ to all ages): the photo stays in Photos and the tray offers it there.
      const now = latestRef.current;
      if (
        valueRef.current !== valueAtStart ||
        now.recordId !== startRecord ||
        now.ruleKey !== startRule
      ) {
        setPending(null);
        return false;
      }
      setPending(null);
      // Kept in Photos only: not added here, so the tray offers it in Photos.
      if (item.keepInPhotos) {
        setNewPhotoNote({ alt: photo.alt_text, reasons: [], keptInPhotos: true });
        return false;
      }
      // Taken for now; given back to the tray if the check turns it down.
      fieldClaimRef.current = item.key;
      void checkNewPhoto(photo.id, photo.alt_text, item.key);
      return true;
    });
    // checkNewPhoto reads the latest props through refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads, pending]);

  // A new photo stopped in the tray, or questions closed before any photo was chosen: the field
  // stops waiting for it.
  const pendingBatchGone = pending ? !uploadSnapshot.batches[pending.batchId] : false;
  useEffect(() => {
    if (pending && (pendingBatchGone || pendingItem?.status === "stopped")) setPending(null);
  }, [pending, pendingItem, pendingBatchGone]);

  async function checkNewPhoto(id: number, alt: string, uploadKey?: string) {
    const ticket = ++newPhotoTicketRef.current;
    setNewPhotoNote(null);
    setNewPhotoCheck({ state: "checking", uploadKey });
    // Turned down (or not checked): the tray offers the photo in Photos instead.
    if (uploadKey) fieldClaimRef.current = uploadKey;
    const giveBack = () => releaseFieldClaim();
    // The field as the check starts: the photo goes in only if it's still the same afterwards.
    const before = latestRef.current;
    const valueBefore = valueRef.current;
    try {
      // A check that never answers doesn't hold Save forever: it becomes "Check again".
      const answer = await withDeadline(
        api.getPhotoPicker(query(before.slot, before.target, id)),
        NEW_PHOTO_CHECK_TIMEOUT_MS,
      );
      if (ticket !== newPhotoTicketRef.current) return;
      const after = latestRef.current;
      if (
        after.ruleKey !== before.ruleKey ||
        after.recordId !== before.recordId ||
        valueRef.current !== valueBefore
      ) {
        setNewPhotoCheck(null);
        giveBack();
        return;
      }
      setNewPhotoCheck(null);
      setManage(answer.access.manage_library);
      const option = answer.options.find((o) => o.id === id) ?? null;
      if (option?.eligible) {
        // Taken: it stays (or becomes again, after "Check again") "added to the form".
        fieldClaimRef.current = null;
        if (uploadKey) uploads?.queue.claim(uploadKey);
        pick(option);
        return;
      }
      setNewPhotoNote({ alt, reasons: option?.reasons ?? [] });
      giveBack();
    } catch {
      if (ticket !== newPhotoTicketRef.current) return;
      // No answer is not a "no": keep the photo so the check can run again (the tray offers it
      // in Photos meanwhile).
      setNewPhotoCheck({ state: "failed", id, alt, uploadKey });
      giveBack();
    }
  }

  function uploadStarted(batchId: string) {
    dropPending();
    const now = latestRef.current;
    setPending({
      batchId,
      valueAtStart: valueRef.current,
      recordId: now.recordId,
      ruleKey: now.ruleKey,
    });
    setOpen(false);
  }

  function pick(option: PhotoPickerOption) {
    ticketRef.current += 1;
    // Chosen by hand while a new photo uploads: that one is left in Photos.
    dropPending();
    ruleCheckPendingRef.current = false;
    setRuleCheck("idle");
    const now = latestRef.current;
    seenRef.current = { rule: now.ruleKey, record: now.recordId, value: option.id };
    resetFocal();
    setCurrent(option);
    setFocal(option.focal_point);
    setPreviewError(false);
    setCleared(null);
    setOpen(false);
    onChangeRef.current(option.id, option);
  }

  function remove() {
    ticketRef.current += 1;
    dropPending();
    ruleCheckPendingRef.current = false;
    setRuleCheck("idle");
    seenRef.current = { rule: ruleKey, record: recordId, value: null };
    resetFocal();
    setCleared(null);
    onChange(null, null);
    chooseRef.current?.focus();
  }

  async function saveFocal() {
    if (!current || !focal) return;
    const id = current.id;
    const ticket = focalTicketRef.current;
    setFocalSaving(true);
    setFocalError(null);
    setFocalSaved(false);
    try {
      const saved = await api.updateLibraryPhoto(id, { focal_point: focal });
      // Another photo or record since the save began: its answer doesn't belong here.
      if (ticket !== focalTicketRef.current) return;
      setCurrent((shown) =>
        shown && shown.id === id ? { ...shown, focal_point: saved.media_asset.focal_point } : shown,
      );
      setFocalSaved(true);
    } catch (error) {
      if (ticket === focalTicketRef.current) setFocalError(error);
    } finally {
      if (ticket === focalTicketRef.current) setFocalSaving(false);
    }
  }

  const fromFallback =
    value !== null && fallback?.id === value && current?.id !== value
      ? {
          id: fallback.id,
          alt_text: fallback.alt_text,
          url: fallback.url,
          thumb_url: fallback.url,
          focal_point: null,
          width: null,
          height: null,
          eligible: fallback.eligible ?? true,
          reasons: fallback.reasons ?? [],
          waiting_for_approval: fallback.waiting_for_approval ?? false,
          hidden_only: false,
        }
      : null;
  const shown = value !== null && current?.id === value ? current : fromFallback;
  const preview = shown ? (shown.url ?? shown.thumb_url) : null;
  const canSetFocus = manage && !disabled && preview !== null && shown === current;
  const focalChanged = shown !== null && (focal ?? null) !== (shown.focal_point ?? null);

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      aria-describedby={help ? helpId : undefined}
      className="space-y-2"
      data-testid={testId}
    >
      <p id={labelId} className="text-sm font-semibold text-neutral-800">
        {label}
      </p>
      {help && (
        <p id={helpId} className="text-sm text-neutral-600">
          {help}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <div className="w-40 shrink-0">
          {pendingActive && pendingItem ? (
            <div
              className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-sm bg-neutral-100"
              data-testid={`${testId}-pending-preview`}
            >
              {pendingItem.previewUrl && (
                <img
                  src={pendingItem.previewUrl}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover opacity-60"
                  onError={(event) => {
                    event.currentTarget.style.visibility = "hidden";
                  }}
                />
              )}
              <Loader2
                className="relative h-7 w-7 animate-spin text-neutral-800 motion-reduce:animate-none"
                aria-hidden="true"
              />
            </div>
          ) : preview ? (
            <FocalPointArea
              image={preview}
              alt={shown!.alt_text}
              value={focal}
              editable={canSetFocus}
              onChange={(next) => {
                setFocal(next);
                setFocalSaved(false);
              }}
              showReadOnlyDot={Boolean(shown!.focal_point)}
              // The whole photo, uncropped, so a click lands where it looks like it does.
              imageClassName="block h-auto w-full"
              testId={`${testId}-focal`}
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center rounded-sm bg-neutral-100 text-neutral-500">
              <ImageOff className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 basis-40 space-y-2">
          <p className="break-words text-[15px] text-neutral-900" data-testid={`${testId}-current`}>
            {value === null
              ? noneText
              : shown
                ? shown.alt_text
                : disabled
                  ? "A photo is chosen."
                  : previewError
                    ? "A photo is chosen (its preview didn't load)."
                    : "Loading the photo…"}
          </p>
          {shown && !shown.eligible && (
            <p className="text-sm font-medium text-amber-800" data-testid={`${testId}-warning`}>
              This photo can't be used here: {reasonsText(shown.reasons)} Choose another.
            </p>
          )}
          {shown && shown.eligible && shown.waiting_for_approval && (
            <WaitingForApproval hiddenOnly={Boolean(shown.hidden_only)} testId={testId} />
          )}
          {!disabled && (
            <div className="flex flex-wrap gap-2">
              <Button
                ref={chooseRef}
                variant="secondary"
                icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setOpen(true)}
                data-testid={`${testId}-choose`}
                aria-describedby={labelId}
              >
                {value === null ? "Choose photo" : "Change photo"}
              </Button>
              {allowNone && value !== null && (
                <Button
                  variant="secondary"
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                  onClick={remove}
                  data-testid={`${testId}-remove`}
                  aria-describedby={labelId}
                >
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {pendingActive && pendingItem && (
        <div
          className="flex flex-wrap items-center gap-2 text-[15px] text-neutral-700"
          role="status"
          data-testid={`${testId}-pending`}
          data-status={pendingItem.status}
        >
          <span className="min-w-0 flex-1 basis-56">
            {!pendingItem.answered
              ? "Your new photo is waiting for its answers."
              : onCheckingChange
                ? "Your new photo is uploading. It's filled in here when it's ready, and Save waits until then."
                : "Your new photo is uploading. It's filled in here when it's ready."}
          </span>
          {!pendingItem.answered && uploads && (
            <Button variant="secondary" onClick={() => uploads.reopen(pendingItem.batchId)}>
              Answer questions
            </Button>
          )}
        </div>
      )}
      {pendingItem &&
        (pendingItem.status === "failed" ||
          pendingItem.status === "conflict" ||
          pendingItem.status === "unknown") && (
          <InlineStatus tone="error" data-testid={`${testId}-upload-failed`}>
            {newPhotoFailureText(pendingItem)}
          </InlineStatus>
        )}
      {newPhotoCheck?.state === "checking" && (
        <p
          className="text-sm text-neutral-600"
          role="status"
          data-testid={`${testId}-checking-upload`}
        >
          Checking your new photo…
        </p>
      )}
      {newPhotoCheck?.state === "failed" && (
        <InlineStatus
          tone="error"
          data-testid={`${testId}-upload-unchecked`}
          action={
            <Button
              variant="secondary"
              onClick={() =>
                void checkNewPhoto(newPhotoCheck.id, newPhotoCheck.alt, newPhotoCheck.uploadKey)
              }
            >
              Check again
            </Button>
          }
        >
          Your new photo is ready, but we couldn't check whether it fits here. Check again.
        </InlineStatus>
      )}
      {newPhotoNote?.keptInPhotos && (
        <InlineStatus tone="info" data-testid={`${testId}-upload-note`}>
          <p className="font-semibold">Your new photo is saved in Photos only.</p>
          <p>“{newPhotoNote.alt}” isn't used here, as you chose.</p>
        </InlineStatus>
      )}
      {newPhotoNote && !newPhotoNote.keptInPhotos && (
        <InlineStatus tone="warning" data-testid={`${testId}-upload-note`}>
          <p className="font-semibold">Your new photo is ready, but it can't be used here.</p>
          <p>
            “{newPhotoNote.alt}”: {reasonsText(newPhotoNote.reasons)} It's saved in Photos for
            places it fits. Choose another photo, or upload a different one.
          </p>
        </InlineStatus>
      )}

      {ruleCheck === "checking" && (
        <p className="text-sm text-neutral-600" role="status" data-testid={`${testId}-checking`}>
          Checking the photo still fits…
        </p>
      )}
      {ruleCheck === "failed" && (
        <InlineStatus
          tone="error"
          data-testid={`${testId}-check-failed`}
          action={
            <Button variant="secondary" onClick={() => setRecheck((n) => n + 1)}>
              Check again
            </Button>
          }
        >
          We couldn't check whether this photo still fits. Check again before you save.
        </InlineStatus>
      )}
      {cleared && (
        <InlineStatus tone="warning" data-testid={`${testId}-cleared`}>
          We took off “{cleared.alt}”: {reasonsText(cleared.reasons)} Choose another photo.
        </InlineStatus>
      )}

      {canSetFocus && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 basis-48 text-sm text-neutral-600">
            Click the photo to set its focus point. It changes everywhere this photo is used.
          </p>
          <Button
            variant="secondary"
            onClick={() => void saveFocal()}
            disabled={!focalChanged}
            loading={focalSaving}
            loadingLabel="Saving…"
            data-testid={`${testId}-save-focus`}
          >
            Save focus point
          </Button>
        </div>
      )}
      {focalSaved && (
        <p className="text-sm text-emerald-800" role="status">
          Focus point saved.
        </p>
      )}
      <ApiErrorMessage error={focalError} fallback="The focus point didn't save. Try again." />

      <PhotoPickerDialog
        api={api}
        open={open}
        onClose={() => setOpen(false)}
        slot={slot}
        label={label}
        value={value}
        onPick={pick}
        onLoaded={(answer) => setManage(answer.access.manage_library)}
        branchId={branchId}
        brandId={brandId}
        brandCategoryId={brandCategoryId}
        onUploadStarted={uploadStarted}
        returnFocusRef={chooseRef}
        altHint={altHint}
      />
    </div>
  );
}
