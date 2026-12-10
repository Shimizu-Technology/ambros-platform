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

/** Where the photo is for, so the upload dialog can fill in the site question. */
const CURRENT_GUAM_SLOTS: ReadonlySet<MediaSlotKey> = new Set(["promotion_hero", "reward_item"]);
const EITHER_SITE_SLOTS: ReadonlySet<MediaSlotKey> = new Set(["event", "event_21"]);

function presetAnswersFor(slot: MediaSlotKey): Partial<PhotoAnswers> {
  if (EITHER_SITE_SLOTS.has(slot)) return {};
  return { site: CURRENT_GUAM_SLOTS.has(slot) ? "current" : "ambros" };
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
}: PhotoPickerDialogProps) {
  const [data, setData] = useState<PhotoPickerResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [search, setSearch] = useState("");
  const [showIneligible, setShowIneligible] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadNote, setUploadNote] = useState<{ alt: string; reasons: string[] } | null>(null);
  const [checkingUpload, setCheckingUpload] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLUListElement | null>(null);
  const ineligibleId = useId();
  const ticketRef = useRef(0);
  const target = useMemo(
    () => ({ branchId, brandId, brandCategoryId }),
    [branchId, brandId, brandCategoryId],
  );

  async function load(includeId?: number | null) {
    const ticket = ++ticketRef.current;
    setLoadError(null);
    try {
      const next = await api.getPhotoPicker(query(slot, target, includeId ?? value));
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
    if (!open) {
      ticketRef.current += 1;
      return;
    }
    setData(null);
    setSearch("");
    setShowIneligible(false);
    setUploadNote(null);
    void load();
    // Loads once per opening, for the slot and target it opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, slot, target]);

  const needle = search.trim().toLowerCase();
  const matches = (option: PhotoPickerOption) =>
    !needle || option.alt_text.toLowerCase().includes(needle);
  const eligible = (data?.options ?? []).filter(
    (option) => option.eligible && !excludeIds?.has(option.id) && matches(option),
  );
  const ineligible = (data?.options ?? []).filter((option) => !option.eligible && matches(option));

  const uploadAccess: MediaLibraryAccess = {
    view_library: false,
    manage_library: data?.access.manage_library ?? false,
    clear_rights: data?.access.clear_rights ?? false,
    can_upload: true,
    upload_slots: [],
    places: [],
  };

  async function uploaded(photo: LibraryPhoto | null) {
    // Refused, slow or stopped: the upload dialog says so and stays open.
    if (!photo || photo.status !== "ready") return;
    setCheckingUpload(true);
    const next = await load(photo.id);
    setCheckingUpload(false);
    setUploadOpen(false);
    const option = next?.options.find((o) => o.id === photo.id) ?? null;
    if (option?.eligible) {
      onPick(option);
      return;
    }
    setUploadNote({
      alt: photo.alt_text,
      reasons: option?.reasons ?? [],
    });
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
          <p className="text-[15px] text-neutral-600" role="status">
            Checking your new photo…
          </p>
        )}
        {uploadNote && (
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
                {needle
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
                        onClick={() => onPick(option)}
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
        presetSlot={{ key: slot, label: data?.label ?? label, branchId, brandId }}
        presetAnswers={presetAnswersFor(slot)}
        onFinished={(photo) => void uploaded(photo)}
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
  fallback?: { id: number; alt_text: string; url: string | null } | null;
  /** For tests and the e2e harness: `${testId}`, `${testId}-choose`, … */
  testId?: string;
  uploadPollMs?: number;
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
  testId = "photo-picker",
  branchId = null,
  brandId = null,
  brandCategoryId = null,
  uploadPollMs,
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
  const ticketRef = useRef(0);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const target = useMemo(
    () => ({ branchId, brandId, brandCategoryId }),
    [branchId, brandId, brandCategoryId],
  );
  // The slot the shown photo was last checked against: a change means the rule changed.
  const checkedSlotRef = useRef<string | null>(null);
  const slotKey = `${slot}|${branchId ?? ""}|${brandId ?? ""}|${brandCategoryId ?? ""}`;

  // The chosen photo's thumbnail and verdict for this slot, loaded when the field doesn't
  // already know it (a saved photo, or the slot changed).
  useEffect(() => {
    const ticket = ++ticketRef.current;
    if (value === null) {
      setCurrent(null);
      setPreviewError(false);
      checkedSlotRef.current = slotKey;
      return;
    }
    const slotChanged = checkedSlotRef.current !== null && checkedSlotRef.current !== slotKey;
    if (current?.id === value && !slotChanged) return;
    setPreviewError(false);
    // View-only staff can't ask the picker (it's for people who manage the section).
    if (disabled && fallback?.id === value) {
      setCurrent(null);
      return;
    }
    void api
      .getPhotoPicker(query(slot, target, value))
      .then((answer) => {
        if (ticket !== ticketRef.current) return;
        setManage(answer.access.manage_library);
        const option = answer.options.find((o) => o.id === value) ?? null;
        checkedSlotRef.current = slotKey;
        if (slotChanged && option && !option.eligible) {
          // The spot's rule changed under this photo: clear it and say why.
          setCleared({ alt: option.alt_text, reasons: option.reasons });
          setCurrent(null);
          onChangeRef.current(null, null);
          return;
        }
        setCurrent(option);
        setFocal(option?.focal_point ?? null);
        if (!option) setPreviewError(true);
      })
      .catch(() => {
        if (ticket !== ticketRef.current) return;
        setPreviewError(true);
      });
    // `current` is read to skip a load the field doesn't need; it never triggers one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, value, slot, slotKey, target, disabled]);

  function pick(option: PhotoPickerOption) {
    ticketRef.current += 1;
    checkedSlotRef.current = slotKey;
    setCurrent(option);
    setFocal(option.focal_point);
    setFocalError(null);
    setFocalSaved(false);
    setPreviewError(false);
    setCleared(null);
    setOpen(false);
    onChange(option.id, option);
  }

  function remove() {
    setCleared(null);
    setFocalError(null);
    setFocalSaved(false);
    onChange(null, null);
    chooseRef.current?.focus();
  }

  async function saveFocal() {
    if (!current || !focal) return;
    const id = current.id;
    setFocalSaving(true);
    setFocalError(null);
    setFocalSaved(false);
    try {
      const saved = await api.updateLibraryPhoto(id, { focal_point: focal });
      setCurrent((shown) =>
        shown && shown.id === id ? { ...shown, focal_point: saved.media_asset.focal_point } : shown,
      );
      setFocalSaved(true);
    } catch (error) {
      setFocalError(error);
    } finally {
      setFocalSaving(false);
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
          eligible: true,
          reasons: [],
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
              imageClassName="block aspect-[4/3] w-full object-cover"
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
      />
    </div>
  );
}
