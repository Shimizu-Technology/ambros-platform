import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { ChevronDown, ChevronRight, ImageOff, ImagePlus, Search, Trash2 } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type { PhotoAnswers } from "../lib/mediaAnswers";
import type {
  LibraryPhoto,
  MediaLibraryAccess,
  MediaSlotKey,
  PhotoPickerOption,
  PhotoPickerQuery,
  PhotoPickerResponse,
} from "../types/admin";
import { ApiErrorMessage, Button, ChoiceTile, Dialog, InlineStatus } from "../ui";
import { FocalPointArea } from "./FocalPointArea";
import { MediaUploadDialog } from "./MediaUploadDialog";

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
  /** Passed to the upload dialog (tests make its status checks fast). */
  uploadPollMs?: number;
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
 * already set. A new upload that's ready and fits is chosen at once; one that doesn't fit stays
 * in Photos and the dialog says why.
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
  uploadPollMs,
  returnFocusRef,
  searchDelayMs = 250,
  altHint = null,
}: PhotoPickerDialogProps) {
  const [data, setData] = useState<PhotoPickerResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [search, setSearch] = useState("");
  const [showIneligible, setShowIneligible] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  // A new photo that isn't used here: it didn't fit, or staff chose "Save to Photos only".
  const [uploadNote, setUploadNote] = useState<{
    alt: string;
    reasons: string[];
    keptInPhotos?: boolean;
  } | null>(null);
  const [checkingUpload, setCheckingUpload] = useState(false);
  // A new photo that's ready but whose check against this spot didn't get an answer.
  const [uncheckedUpload, setUncheckedUpload] = useState<{ id: number; alt: string } | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLUListElement | null>(null);
  const ineligibleId = useId();
  const ticketRef = useRef(0);
  // One picker session: bumped when the dialog opens or closes and when a photo is chosen. An
  // upload belongs to the session it started in, so one finishing after the dialog closed, or
  // after another photo was chosen, never replaces that choice.
  const sessionRef = useRef(0);
  const uploadSessionRef = useRef(-1);
  const searchTextRef = useRef("");
  const target = useMemo(
    () => ({ branchId, brandId, brandCategoryId }),
    [branchId, brandId, brandCategoryId],
  );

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
    // A check still out belongs to the session just ended: never leave its "Checking…" behind.
    setCheckingUpload(false);
    if (!open) {
      ticketRef.current += 1;
      setUploadOpen(false);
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

  function choose(option: PhotoPickerOption) {
    sessionRef.current += 1;
    setCheckingUpload(false);
    onPick(option);
  }

  /** Checks a new photo against this spot: chosen if it fits, explained if not. */
  async function checkUpload(id: number, alt: string) {
    const session = sessionRef.current;
    setCheckingUpload(true);
    setUncheckedUpload(null);
    const next = await load(id);
    if (session !== sessionRef.current) return;
    setCheckingUpload(false);
    setUploadOpen(false);
    if (!next) {
      // No answer is not a "no": keep the photo so the check can run again.
      setUncheckedUpload({ id, alt });
      return;
    }
    const option = next.options.find((o) => o.id === id) ?? null;
    if (option?.eligible) {
      choose(option);
      return;
    }
    setUploadNote({ alt, reasons: option?.reasons ?? [] });
  }

  function uploaded(photo: LibraryPhoto | null, info?: { keptInPhotos: boolean }) {
    // Refused, slow or stopped: the upload dialog says so and stays open.
    if (!photo || photo.status !== "ready") return;
    // The picker closed, or another photo was chosen, since this upload started.
    if (uploadSessionRef.current !== sessionRef.current) return;
    // Staff chose "Save to Photos only": never put it here, even if it would fit now.
    if (info?.keptInPhotos) {
      setUploadOpen(false);
      setUploadNote({ alt: photo.alt_text, reasons: [], keptInPhotos: true });
      return;
    }
    void checkUpload(photo.id, photo.alt_text);
  }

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
            variant="secondary"
            icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              setUploadNote(null);
              setUncheckedUpload(null);
              uploadSessionRef.current = sessionRef.current;
              setUploadOpen(true);
            }}
            disabled={!data}
            fullWidthOnMobile
            data-testid="photo-picker-upload"
          >
            Upload a new photo
          </Button>
        </div>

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
                onClick={() => void checkUpload(uncheckedUpload.id, uncheckedUpload.alt)}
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

      <MediaUploadDialog
        api={api}
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        access={uploadAccess}
        presetSlot={{ key: slot, label: data?.label ?? label, branchId, brandId, brandCategoryId }}
        presetAnswers={uploadPreset.answers}
        siteDecided={uploadPreset.siteDecided}
        onFinished={uploaded}
        {...(uploadPollMs !== undefined ? { pollMs: uploadPollMs, maxPollMs: uploadPollMs } : {})}
      />
    </>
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
  } | null;
  /**
   * True while a photo is being checked against a changed rule (or that check failed), so the
   * form can hold Save until it knows whether the photo still fits.
   */
  onCheckingChange?: (checking: boolean) => void;
  /**
   * Which record the form is editing (an event's id, or "new"). Islands and brands are told apart
   * by `branchId` and `brandId` already. A new record is never a rule change: only the slot or the
   * brand's kind changing under the same record and photo clears a photo that no longer fits.
   */
  recordKey?: string | number | null;
  /** For tests and the e2e harness: `${testId}`, `${testId}-choose`, … */
  testId?: string;
  uploadPollMs?: number;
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
  uploadPollMs,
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
  // Leaving the form (it closes, another record opens) drops every answer still out, so an old
  // check can never clear the photo of the form that's open now.
  const onCheckingRef = useRef(onCheckingChange);
  useEffect(() => {
    onCheckingRef.current = onCheckingChange;
  });
  useEffect(
    () => () => {
      ticketRef.current += 1;
      focalTicketRef.current += 1;
      // A form that closes mid-check doesn't stay blocked.
      onCheckingRef.current?.(false);
    },
    [],
  );
  useEffect(() => {
    onCheckingRef.current?.(ruleCheck !== "idle");
  }, [ruleCheck]);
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
    } else if (prev.rule !== ruleKey) {
      // The rule changed under this record and photo, even while an earlier lookup was still
      // out: the photo must be checked against the new rule before the form can trust it.
      ruleCheckPendingRef.current = true;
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

  function pick(option: PhotoPickerOption) {
    ticketRef.current += 1;
    ruleCheckPendingRef.current = false;
    setRuleCheck("idle");
    seenRef.current = { rule: ruleKey, record: recordId, value: option.id };
    resetFocal();
    setCurrent(option);
    setFocal(option.focal_point);
    setPreviewError(false);
    setCleared(null);
    setOpen(false);
    onChange(option.id, option);
  }

  function remove() {
    ticketRef.current += 1;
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
          {preview ? (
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
        uploadPollMs={uploadPollMs}
        returnFocusRef={chooseRef}
        altHint={altHint}
      />
    </div>
  );
}
