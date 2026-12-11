import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Clock, ImageOff, ImagePlus, Images } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { photoStatus } from "../lib/mediaAnswers";
import type {
  AdminMeResponse,
  AdminSectionId,
  LibraryPhoto,
  MediaApprovalQueue,
  MediaLibraryAccess,
  MediaLibraryQuery,
  MediaPhotoDetail,
} from "../types/admin";
import {
  ApiErrorMessage,
  Button,
  Card,
  EmptyState,
  Field,
  OptionList,
  Select,
  TextInput,
  Toast,
  Toggle,
} from "../ui";
import { MediaDetailDialog } from "./MediaDetailDialog";
import { useUploadQueue, useUploadSnapshot } from "./UploadQueueProvider";
import { ScreenHeader } from "./ScreenHeader";

const PER_PAGE = 24;

const CHIP_TONE: Record<ReturnType<typeof photoStatus>["tone"], string> = {
  neutral: "bg-neutral-100 text-neutral-800",
  success: "bg-emerald-100 text-emerald-900",
  warning: "bg-amber-100 text-amber-900",
  danger: "bg-red-100 text-red-900",
};

type StatusFilter = NonNullable<MediaLibraryQuery["status"]>;

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "current", label: "Everything except archived" },
  { value: "ready", label: "Ready" },
  { value: "not_cleared", label: "Waiting for approval" },
  { value: "processing", label: "Processing" },
  { value: "refused", label: "Refused" },
  { value: "archived", label: "Archived" },
];

export interface MediaLibraryViewProps {
  api: AdminApiClient;
  me: AdminMeResponse;
  onNavigate: (section: AdminSectionId) => void;
  /** Search waits this long after the last key press. */
  searchDelayMs?: number;
  /** A photo to open, from the upload tray's "Open in Photos" (null: just the screen). */
  openPhotoRequest?: { id: number | null; nonce: number } | null;
  /** The request was acted on: the shell forgets it, so it isn't acted on again later. */
  onPhotoRequestHandled?: () => void;
}

function FilterSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-hairline px-3">
      <span id={id} className="text-[15px] font-semibold text-neutral-800">
        {label}
      </span>
      <Toggle checked={checked} onChange={onChange} labelledBy={id} />
    </div>
  );
}

/** A starting status filter from the address (the Overview's "Approve photos" tile). */
function statusFromUrl(): StatusFilter {
  if (typeof window === "undefined") return "current";
  const raw = new URLSearchParams(window.location.search).get("status");
  return STATUS_OPTIONS.some((option) => option.value === raw) ? (raw as StatusFilter) : "current";
}

function initialPhotoId(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("photo");
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

/**
 * Photos (slice M2): the media library as a grid with search, plain filters and pages; an upload
 * dialog; and a detail panel per photo. What anyone may do comes from the API's `access` answer,
 * and the API checks every request again.
 */
export function MediaLibraryView({
  api,
  me,
  onNavigate,
  searchDelayMs = 300,
  openPhotoRequest = null,
  onPhotoRequestHandled,
}: MediaLibraryViewProps) {
  const [words, setWords] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>(statusFromUrl);
  const [place, setPlace] = useState("");
  const [showsAlcohol, setShowsAlcohol] = useState(false);
  const [waitingOnSupplier, setWaitingOnSupplier] = useState(false);
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(1);

  const [photos, setPhotos] = useState<LibraryPhoto[] | null>(null);
  const [total, setTotal] = useState(0);
  const [access, setAccess] = useState<MediaLibraryAccess | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [toast, setToast] = useState<{ message: string; nonce: number } | null>(null);
  // The approval queue's size (slice M-Rights), for people who see the whole library.
  const [approvalQueue, setApprovalQueue] = useState<MediaApprovalQueue | null>(null);

  const [openId, setOpenId] = useState<number | null>(initialPhotoId);
  // A photo just made ready (or refused) by the tray: the open panel refreshes its picture
  // and status, never the answers being edited.
  const [detailImageRefresh, setDetailImageRefresh] = useState(0);
  const uploads = useUploadQueue();
  const uploadSnapshot = useUploadSnapshot(uploads?.queue);
  const requestRef = useRef(0);

  // The starting filter is used once: going back to Photos later starts unfiltered.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("status")) return;
    url.searchParams.delete("status");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  // Search after a short pause in typing, from page 1.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ(words);
      setPage(1);
    }, searchDelayMs);
    return () => window.clearTimeout(timer);
  }, [words, searchDelayMs]);

  const load = useCallback(async () => {
    const ticket = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const answer = await api.listLibraryPhotos({
        page,
        perPage: PER_PAGE,
        q,
        status,
        place: place || undefined,
        showsAlcohol,
        waitingOnSupplier,
        mine,
      });
      if (ticket !== requestRef.current) return;
      setPhotos(answer.media_assets);
      setTotal(answer.meta.total);
      setAccess(answer.access);
      if (answer.access.view_library) {
        // A count that doesn't load just leaves the note out.
        void api
          .getMediaApprovalQueue()
          .then((queue) => {
            if (ticket === requestRef.current) setApprovalQueue(queue);
          })
          .catch(() => undefined);
      }
    } catch (error) {
      if (ticket !== requestRef.current) return;
      setLoadError(error);
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  }, [api, page, q, status, place, showsAlcohol, waitingOnSupplier, mine]);

  useEffect(() => {
    void load();
  }, [load]);

  const say = (message: string) => setToast({ message, nonce: Date.now() });
  const filter =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };

  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const filtered =
    q !== "" || status !== "current" || place !== "" || showsAlcohol || waitingOnSupplier || mine;
  // The tray's "Open in Photos" (this screen may already be on view): acted on once.
  const requestNonce = openPhotoRequest?.nonce ?? null;
  const handledRef = useRef(onPhotoRequestHandled);
  handledRef.current = onPhotoRequestHandled;
  useEffect(() => {
    if (requestNonce === null) return;
    if (openPhotoRequest?.id) setOpenId(openPhotoRequest.id);
    handledRef.current?.();
    // Each request once, by its nonce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestNonce]);

  // Photos uploading in the tray, followed per upload (not per photo: a replacement keeps the
  // photo's id): the list refreshes on each change, and the open panel refreshes its picture and
  // status when its photo is made ready or refused.
  const uploadStates = uploadSnapshot.items
    .filter((item) => item.photo)
    .map((item) => `${item.key}:${item.photo!.id}:${item.status}`)
    .join(",");
  const seenUploads = useRef(uploadStates);
  const openIdRef = useRef(openId);
  useEffect(() => {
    openIdRef.current = openId;
  }, [openId]);
  useEffect(() => {
    const before = new Set(seenUploads.current.split(","));
    seenUploads.current = uploadStates;
    const changed = uploadStates.split(",").filter((entry) => entry && !before.has(entry));
    if (changed.length === 0) return;
    void load();
    const touchesOpen = changed.some((entry) => {
      const [, photoId, status] = entry.split(":");
      return (
        Number(photoId) === openIdRef.current &&
        (status === "ready" || status === "failed" || status === "conflict")
      );
    });
    if (touchesOpen) setDetailImageRefresh((n) => n + 1);
  }, [uploadStates, load]);

  function addPhotos() {
    if (!access || !uploads) return;
    uploads.openUploader({ access, multiple: true, label: "Photos" });
  }

  function replacePhoto(detail: MediaPhotoDetail) {
    if (!access || !uploads) return;
    uploads.openUploader({ access, replacing: detail.media_asset, label: "Replacement photo" });
  }

  return (
    <div className="space-y-6" data-testid="media-library-view">
      <ScreenHeader
        section="media"
        note={
          access && !access.view_library
            ? "You see the photos you uploaded."
            : access && !access.manage_library
              ? "You can look, but not change anything."
              : undefined
        }
        actions={
          access?.can_upload ? (
            <Button
              variant="primary"
              icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
              onClick={addPhotos}
              disabled={!uploads}
              data-testid="media-add-photos"
            >
              Add photos
            </Button>
          ) : undefined
        }
      />

      {approvalQueue && approvalQueue.waiting > 0 && status !== "not_cleared" && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-950"
          data-testid="media-approval-queue"
        >
          <Clock className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          <p className="min-w-0 flex-1 basis-56 text-[15px]">
            <span className="font-semibold">
              {approvalQueue.waiting === 1
                ? "1 photo is waiting for approval."
                : `${approvalQueue.waiting} photos are waiting for approval.`}
            </span>{" "}
            {approvalQueue.on_records > 0 &&
              (approvalQueue.on_records === 1
                ? "1 of them is on a record that stays hidden on the live site until it's approved. "
                : `${approvalQueue.on_records} of them are on records that stay hidden on the live site until they're approved. `)}
            {access?.clear_rights
              ? "Open one to approve it."
              : "The Owner or a marketing lead approves them."}
          </p>
          <Button variant="secondary" onClick={() => filter(setStatus)("not_cleared")}>
            Show them
          </Button>
        </div>
      )}

      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            label="Search"
            help="Words in the description or the credit."
            className="md:col-span-3"
          >
            <TextInput
              type="search"
              value={words}
              onChange={(event) => setWords(event.target.value)}
            />
          </Field>
          <Field label="Can be used on…">
            <Select value={place} onChange={(event) => filter(setPlace)(event.target.value)}>
              <option value="">Anywhere</option>
              {access && (
                <OptionList
                  items={access.places}
                  getId={(option) => option.key}
                  getText={(option) => option.label}
                />
              )}
            </Select>
          </Field>
          <Field label="Status">
            <Select
              value={status}
              onChange={(event) => filter(setStatus)(event.target.value as StatusFilter)}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <FilterSwitch
            label="Shows alcohol"
            checked={showsAlcohol}
            onChange={filter(setShowsAlcohol)}
          />
          <FilterSwitch
            label="Needs supplier approval"
            checked={waitingOnSupplier}
            onChange={filter(setWaitingOnSupplier)}
          />
          {access?.view_library !== false && (
            <FilterSwitch label="Uploaded by me" checked={mine} onChange={filter(setMine)} />
          )}
        </div>
      </Card>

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

      {photos === null && loadError === null && (
        <p className="text-[15px] text-neutral-600" role="status">
          Loading photos…
        </p>
      )}

      {photos !== null && photos.length === 0 && (
        <Card>
          <EmptyState
            icon={<Images aria-hidden="true" />}
            action={
              !filtered && access?.can_upload ? (
                <Button variant="primary" onClick={addPhotos} disabled={!uploads}>
                  Add the first photo
                </Button>
              ) : undefined
            }
          >
            {filtered
              ? "No photos match. Try other words or filters."
              : access && !access.view_library
                ? "You haven't uploaded any photos yet."
                : "No photos yet."}
          </EmptyState>
        </Card>
      )}

      {photos !== null && photos.length > 0 && (
        <>
          <p className="text-[15px] text-neutral-600" aria-live="polite">
            {total === 1 ? "1 photo" : `${total} photos`}
            {pages > 1 ? `, page ${page} of ${pages}` : ""}
            {loading ? " (updating…)" : ""}
          </p>
          <ul
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
            data-testid="photo-grid"
          >
            {photos.map((photo) => {
              const chip = photoStatus(photo);
              return (
                <li key={photo.id} className="min-w-0">
                  <a
                    href={`?section=media&photo=${photo.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      setOpenId(photo.id);
                    }}
                    data-testid="photo-tile"
                    className="flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-white text-left transition-colors duration-150 hover:border-neutral-400 motion-reduce:transition-none"
                  >
                    <span className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-neutral-100">
                      {photo.thumb_url ? (
                        <img
                          src={photo.thumb_url}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                          style={
                            photo.focal_point ? { objectPosition: photo.focal_point } : undefined
                          }
                        />
                      ) : (
                        <ImageOff className="h-7 w-7 text-neutral-400" aria-hidden="true" />
                      )}
                    </span>
                    <span className="flex flex-1 flex-col gap-2 p-3">
                      <span className="line-clamp-2 break-words text-[15px] text-neutral-900">
                        {photo.alt_text}
                      </span>
                      <span className="mt-auto flex flex-wrap gap-1">
                        {/* Wraps, unlike Badge: two tiles a row leave little room on a phone. */}
                        <span
                          className={`max-w-full rounded-md px-2 py-0.5 text-xs font-semibold ${CHIP_TONE[chip.tone]}`}
                        >
                          {chip.label}
                        </span>
                      </span>
                      {photo.status === "refused" && photo.refusal_reason && (
                        <span className="text-sm text-red-800">{photo.refusal_reason}</span>
                      )}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          {pages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                onClick={() => setPage((n) => Math.max(1, n - 1))}
                disabled={page <= 1 || loading}
              >
                Previous
              </Button>
              <span className="text-[15px] text-neutral-700">
                Page {page} of {pages}
              </span>
              <Button
                variant="secondary"
                onClick={() => setPage((n) => Math.min(pages, n + 1))}
                disabled={page >= pages || loading}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}

      {access && (
        <>
          <MediaDetailDialog
            api={api}
            me={me}
            photoId={openId}
            access={access}
            imageRefreshKey={detailImageRefresh}
            onClose={() => setOpenId(null)}
            onChanged={(message) => {
              say(message);
              void load();
            }}
            onReplace={replacePhoto}
            onNavigate={onNavigate}
          />
        </>
      )}

      <Toast
        message={toast?.message ?? null}
        nonce={toast?.nonce}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
