import { ArrowDown, ArrowUp, ImagePlus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";
import type { AdminMediaAsset, AdminMosaicMediaRef } from "../types/admin";

export interface MosaicTileDraft {
  media_asset_id: number;
  focal_point: string;
  media: AdminMosaicMediaRef | AdminMediaAsset | null;
}

export type OpenPageSlotKey = "brands_door_media_id" | "team_media_id";

export interface OpenPageSlot {
  key: OpenPageSlotKey;
  label: string;
  value: number | null;
  /** The saved media ref (with the server's safety verdict), if any. */
  saved: AdminMosaicMediaRef | null;
}

interface HeroMosaicEditorProps {
  targetMediaId: number | null;
  targetMedia?: AdminMosaicMediaRef | null;
  tiles: MosaicTileDraft[];
  eligibleMedia: AdminMediaAsset[];
  mediaStatus: "loading" | "ready" | "error";
  onRetryMedia: () => void;
  /** False when the editor sits in a disabled (read-only) form; the parent shows the retry. */
  showMediaRetry?: boolean;
  onTargetChange: (id: number | null) => void;
  onTilesChange: (tiles: MosaicTileDraft[]) => void;
  slots?: OpenPageSlot[];
  onSlotChange?: (key: OpenPageSlotKey, id: number | null) => void;
  /** Short visible captions printed under the photos (the alt text stays on the <img>). */
  captions?: { key: PhotoCaptionKey; label: string; value: string }[];
  onCaptionChange?: (key: PhotoCaptionKey, value: string) => void;
}

export type PhotoCaptionKey = "hero_mosaic_caption" | "team_media_caption";

/** "x% y%", each value 0–100 (left, then top). */
const FOCAL_POINT_PATTERN = /^(100|[1-9]?\d)% (100|[1-9]?\d)%$/;

/**
 * Label for a saved photo that is not in the picker list. Only the server's verdict on the
 * saved ref says "unsafe"; a pending or failed picker request never does.
 */
function currentPhotoLabel(saved: AdminMosaicMediaRef | null | undefined) {
  const name = saved ? saved.alt_text || saved.object_key : "Current photo";
  if (saved && saved.open_page_safe === false) return `${name} (hidden: no longer open-safe)`;
  return saved ? `${name} (current)` : "Current photo";
}

export function isValidFocalPoint(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || FOCAL_POINT_PATTERN.test(trimmed);
}

/** Why a photo is hidden from the public mosaic, mirroring the API's open-safe invariant. */
function mosaicBlockers(media: AdminMosaicMediaRef | AdminMediaAsset | null): string[] {
  if (!media) return ["Photo not found"];
  const reasons: string[] = [];
  if (media.usage_scope !== "open_corporate" && media.usage_scope !== "archival_corporate") {
    reasons.push("Not an open corporate photo");
  }
  if (media.depicts_alcohol_or_tobacco) reasons.push("Shows alcohol or tobacco");
  if (media.needs_supplier_clearance) reasons.push("Needs supplier clearance");
  if (media.shows_minors) reasons.push("Shows minors");
  if (!media.serveable_in_current_mode) reasons.push("License not cleared for this site");
  return reasons;
}

function labelFor(media: AdminMosaicMediaRef | AdminMediaAsset | null, fallbackId: number) {
  if (!media) return `Media #${fallbackId}`;
  return media.alt_text || media.object_key;
}

/**
 * Ordered, admin-managed mosaic list plus the hero target photo. The picker only offers
 * photos that pass the open-safe mosaic rule; the API re-checks every save (422) and the
 * public site re-checks on every read.
 */
export function HeroMosaicEditor({
  targetMediaId,
  targetMedia = null,
  tiles,
  eligibleMedia,
  mediaStatus,
  onRetryMedia,
  showMediaRetry = true,
  onTargetChange,
  onTilesChange,
  slots = [],
  onSlotChange,
  captions = [],
  onCaptionChange,
}: HeroMosaicEditorProps) {
  const [pendingAddId, setPendingAddId] = useState("");
  const usedIds = new Set(tiles.map((tile) => tile.media_asset_id));
  const addable = eligibleMedia.filter((media) => !usedIds.has(media.id));
  const targetInList = eligibleMedia.some((media) => media.id === targetMediaId);

  const move = (index: number, delta: number) => {
    const next = [...tiles];
    const swapWith = index + delta;
    if (swapWith < 0 || swapWith >= next.length) return;
    [next[index], next[swapWith]] = [next[swapWith]!, next[index]!];
    onTilesChange(next);
  };

  const addTile = () => {
    const id = Number.parseInt(pendingAddId, 10);
    // Resolve against what is addable *now* (Reset may have restored this photo meanwhile).
    const media = addable.find((m) => m.id === id);
    if (!media) {
      setPendingAddId("");
      return;
    }
    onTilesChange([...tiles, { media_asset_id: media.id, focal_point: "", media }]);
    setPendingAddId("");
  };

  return (
    <section
      className="rounded-xl border p-6 space-y-5"
      aria-labelledby="ss-mosaic-heading"
      style={{
        backgroundColor: "var(--ambros-white)",
        borderColor: "var(--ambros-hairline)",
      }}
    >
      <div className="space-y-1">
        <h2 id="ss-mosaic-heading" className="text-lg font-bold tracking-tight text-neutral-950">
          Homepage Mosaic &amp; Photos
        </h2>
        <p className="text-sm text-neutral-600">
          People and history photos fly together and become the hero photo. Only open corporate
          photos with no alcohol or tobacco, no supplier clearance needed and no minors can be used.
          If a photo is flagged later, the public site drops it right away.
        </p>
      </div>

      {mediaStatus === "error" && !showMediaRetry ? null : mediaStatus === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="m-0 text-sm font-medium text-red-700">
            Unable to load open-safe photos. Your other edits are kept.
          </p>
          <button
            type="button"
            onClick={onRetryMedia}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry photos
          </button>
        </div>
      ) : mediaStatus === "loading" ? (
        <p className="m-0 text-sm text-neutral-600" role="status">
          Loading open-safe photos…
        </p>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="ss-mosaic-target"
          className="block text-xs font-semibold uppercase tracking-wider text-neutral-700"
        >
          Hero Photo (Mosaic Settles Here)
        </label>
        <select
          id="ss-mosaic-target"
          value={targetMediaId ?? ""}
          onChange={(e) => onTargetChange(e.target.value ? Number(e.target.value) : null)}
          className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none"
        >
          <option value="">No hero photo (headline on paper)</option>
          {targetMediaId !== null && !targetInList ? (
            <option value={targetMediaId}>
              {currentPhotoLabel(targetMedia?.id === targetMediaId ? targetMedia : null)}
            </option>
          ) : null}
          {eligibleMedia.map((media) => (
            <option key={media.id} value={media.id}>
              {media.alt_text || media.object_key}
            </option>
          ))}
        </select>
      </div>

      {captions.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {captions.map((caption) => (
            <div key={caption.key} className="space-y-1.5">
              <label
                htmlFor={`ss-caption-${caption.key}`}
                className="block text-xs font-semibold uppercase tracking-wider text-neutral-700"
              >
                {caption.label}
              </label>
              <input
                id={`ss-caption-${caption.key}`}
                type="text"
                maxLength={80}
                value={caption.value}
                onChange={(e) => onCaptionChange?.(caption.key, e.target.value)}
                placeholder="Short caption, e.g. Ambros headquarters · Harmon, Guam"
                className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3.5 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none"
              />
            </div>
          ))}
        </div>
      ) : null}

      {slots.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {slots.map((slot) => {
            const inList = eligibleMedia.some((media) => media.id === slot.value);
            return (
              <div key={slot.key} className="space-y-1.5">
                <label
                  htmlFor={`ss-slot-${slot.key}`}
                  className="block text-xs font-semibold uppercase tracking-wider text-neutral-700"
                >
                  {slot.label}
                </label>
                <select
                  id={`ss-slot-${slot.key}`}
                  value={slot.value ?? ""}
                  onChange={(e) =>
                    onSlotChange?.(slot.key, e.target.value ? Number(e.target.value) : null)
                  }
                  className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none"
                >
                  <option value="">No photo</option>
                  {slot.value !== null && !inList ? (
                    <option value={slot.value}>
                      {currentPhotoLabel(slot.saved?.id === slot.value ? slot.saved : null)}
                    </option>
                  ) : null}
                  {eligibleMedia.map((media) => (
                    <option key={media.id} value={media.id}>
                      {media.alt_text || media.object_key}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="m-0 text-sm font-bold text-neutral-950">
            Mosaic Photos <span className="font-normal text-neutral-600">({tiles.length})</span>
          </h3>
          <p className="m-0 text-xs text-neutral-600">
            Phones show fewer tiles, so the first photos matter most.
          </p>
        </div>

        {tiles.length === 0 ? (
          <p className="m-0 rounded-lg border border-dashed border-neutral-300 p-4 text-sm text-neutral-600">
            No mosaic photos yet. The homepage shows the hero photo on its own.
          </p>
        ) : (
          <ol className="m-0 list-none space-y-2 p-0" aria-label="Mosaic photo order">
            {tiles.map((tile, index) => {
              const blockers = mosaicBlockers(tile.media);
              const label = labelFor(tile.media, tile.media_asset_id);
              const focalInvalid = !isValidFocalPoint(tile.focal_point);
              return (
                <li
                  key={tile.media_asset_id}
                  data-testid={`mosaic-tile-${tile.media_asset_id}`}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-white p-2.5"
                >
                  <span className="w-6 text-center text-xs font-semibold tabular-nums text-neutral-500">
                    {index + 1}
                  </span>
                  {tile.media?.url ? (
                    <img
                      src={tile.media.url}
                      alt=""
                      className="h-12 w-16 shrink-0 rounded object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <span className="h-12 w-16 shrink-0 rounded bg-neutral-100" />
                  )}
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="m-0 truncate text-sm font-medium text-neutral-950">{label}</p>
                    {blockers.length > 0 ? (
                      <p className="m-0 inline-flex items-center gap-1 text-xs font-medium text-red-700">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Hidden from the public mosaic: {blockers.join(", ")}
                      </p>
                    ) : null}
                  </div>
                  <div className="w-28 shrink-0">
                    <label className="sr-only" htmlFor={`ss-mosaic-focal-${tile.media_asset_id}`}>
                      Focal point for {label}
                    </label>
                    <input
                      id={`ss-mosaic-focal-${tile.media_asset_id}`}
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="50% 40%"
                      value={tile.focal_point}
                      aria-invalid={focalInvalid}
                      onChange={(e) =>
                        onTilesChange(
                          tiles.map((t, i) =>
                            i === index ? { ...t, focal_point: e.target.value } : t,
                          ),
                        )
                      }
                      className={`w-full min-h-10 rounded-lg border bg-white px-2.5 text-sm tabular-nums text-neutral-950 focus:outline-none ${
                        focalInvalid
                          ? "border-red-500"
                          : "border-neutral-300 focus:border-neutral-950"
                      }`}
                    />
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                      aria-label={`Move ${label} up`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-300 text-neutral-800 disabled:opacity-40"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={index === tiles.length - 1}
                      aria-label={`Move ${label} down`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-300 text-neutral-800 disabled:opacity-40"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onTilesChange(tiles.filter((_, i) => i !== index))}
                      aria-label={`Remove ${label} from the mosaic`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-300 text-red-700"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5">
            <label
              htmlFor="ss-mosaic-add"
              className="block text-xs font-semibold uppercase tracking-wider text-neutral-700"
            >
              Add an Open-Safe Photo
            </label>
            <select
              id="ss-mosaic-add"
              value={pendingAddId}
              onChange={(e) => setPendingAddId(e.target.value)}
              className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none"
            >
              <option value="">
                {addable.length === 0 ? "No more open-safe photos" : "Choose a photo"}
              </option>
              {addable.map((media) => (
                <option key={media.id} value={media.id}>
                  {media.alt_text || media.object_key}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={addTile}
            disabled={!pendingAddId}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-50 transition-transform duration-150 active:scale-[0.97]"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            Add to Mosaic
          </button>
        </div>
      </div>
    </section>
  );
}
