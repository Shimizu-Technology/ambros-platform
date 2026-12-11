import { ImagePlus, ShieldAlert, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import type { AdminApiClient } from "../lib/api";
import { Button, IconButton, ReorderableList } from "../ui";
import type { AdminMosaicMediaRef, PhotoPickerOption } from "../types/admin";
import { PhotoPicker, PhotoPickerDialog } from "./PhotoPicker";

export interface MosaicTileDraft {
  media_asset_id: number;
  focal_point: string;
  /** The saved ref (with the server's flags), or the picker's photo for a tile added now. */
  media: AdminMosaicMediaRef | PhotoPickerOption | null;
}

export type OpenPageSlotKey =
  "hero_then_media_id" | "hero_now_media_id" | "brands_door_media_id" | "team_media_id";

export interface OpenPageSlot {
  key: OpenPageSlotKey;
  label: string;
  value: number | null;
  help?: string;
  /** The saved photo, shown to view-only staff without asking the picker. */
  saved?: AdminMosaicMediaRef | null;
}

interface HeroMosaicEditorProps {
  api: AdminApiClient;
  targetMediaId: number | null;
  targetSaved?: AdminMosaicMediaRef | null;
  tiles: MosaicTileDraft[];
  /** False for view-only staff: no photo buttons, move arrows or drag handles. */
  canEdit?: boolean;
  /** True while the homepage saves: moves wait and Undo is withdrawn (the save sends this order). */
  saving?: boolean;
  /** Each photo field reports while it's busy (a new photo uploading, a check), so Save waits. */
  onPhotoBusy?: (field: string) => (busy: boolean) => void;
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

export function isValidFocalPoint(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || FOCAL_POINT_PATTERN.test(trimmed);
}

function isPickerPhoto(
  media: AdminMosaicMediaRef | PhotoPickerOption | null,
): media is PhotoPickerOption {
  return media !== null && "eligible" in media;
}

/** Why a photo is hidden from the public mosaic, mirroring the API's open-safe invariant. */
function mosaicBlockers(media: AdminMosaicMediaRef | PhotoPickerOption | null): string[] {
  if (!media) return ["Photo not found"];
  if (isPickerPhoto(media)) return media.eligible ? [] : media.reasons;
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

function labelFor(media: AdminMosaicMediaRef | PhotoPickerOption | null, fallbackId: number) {
  if (!media) return `Photo #${fallbackId}`;
  return media.alt_text || ("object_key" in media ? media.object_key : `Photo #${fallbackId}`);
}

/** A saved photo for the field to show without the picker, with the server's verdict kept. */
function savedFallback(saved: AdminMosaicMediaRef | null | undefined) {
  if (!saved) return null;
  const reasons = mosaicBlockers(saved).map((reason) => `${reason}.`);
  return {
    id: saved.id,
    alt_text: saved.alt_text,
    url: saved.url,
    eligible: saved.open_page_safe === false ? false : reasons.length === 0,
    reasons,
  };
}

function tileImage(media: AdminMosaicMediaRef | PhotoPickerOption | null) {
  if (!media) return null;
  return isPickerPhoto(media) ? (media.thumb_url ?? media.url) : media.url;
}

/**
 * Ordered, admin-managed mosaic list plus the hero target photo. The picker only offers
 * photos that pass the open-safe mosaic rule; the API re-checks every save (422) and the
 * public site re-checks on every read.
 */
export function HeroMosaicEditor({
  api,
  targetMediaId,
  targetSaved = null,
  tiles,
  canEdit = true,
  saving = false,
  onPhotoBusy,
  onTargetChange,
  onTilesChange,
  slots = [],
  onSlotChange,
  captions = [],
  onCaptionChange,
}: HeroMosaicEditorProps) {
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const usedIds = new Set(tiles.map((tile) => tile.media_asset_id));

  const addTile = (photo: PhotoPickerOption) => {
    setAdding(false);
    if (usedIds.has(photo.id)) return;
    onTilesChange([...tiles, { media_asset_id: photo.id, focal_point: "", media: photo }]);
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

      <PhotoPicker
        api={api}
        slot="homepage"
        label="Hero photo (the mosaic settles here)"
        noneText="No hero photo (the headline shows on paper)"
        value={targetMediaId}
        fallback={savedFallback(targetSaved)}
        onChange={(id) => onTargetChange(id)}
        disabled={!canEdit}
        onCheckingChange={onPhotoBusy?.("hero")}
        testId="homepage-hero-photo"
      />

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
        <div className="grid gap-6 sm:grid-cols-2">
          {slots.map((slot) => (
            <PhotoPicker
              key={slot.key}
              api={api}
              slot="homepage"
              label={slot.label}
              help={slot.help}
              value={slot.value}
              fallback={savedFallback(slot.saved)}
              onChange={(id) => onSlotChange?.(slot.key, id)}
              disabled={!canEdit}
              onCheckingChange={onPhotoBusy?.(slot.key)}
              testId={`homepage-${slot.key.replace(/_media_id$/, "").replace(/_/g, "-")}`}
            />
          ))}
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
          <ReorderableList
            items={tiles}
            getId={(tile) => tile.media_asset_id}
            getLabel={(tile) => labelFor(tile.media, tile.media_asset_id)}
            label="Mosaic photo order"
            // The mosaic saves with the homepage form, so a move only changes the draft.
            savedMessage="Order changed. Save the homepage to publish it."
            canReorder={canEdit}
            locked={saving}
            onReorder={(ids) => {
              // Only ids still in the list (never an undefined tile), then any tile the ids missed.
              const byId = new Map(tiles.map((tile) => [tile.media_asset_id, tile]));
              const ordered = ids.flatMap((id) => {
                const tile = byId.get(id);
                return tile ? [tile] : [];
              });
              const rest = tiles.filter((tile) => !ids.includes(tile.media_asset_id));
              onTilesChange([...ordered, ...rest]);
            }}
            itemTestId={(tile) => `mosaic-tile-${tile.media_asset_id}`}
            renderItem={(tile, index) => {
              const blockers = mosaicBlockers(tile.media);
              const label = labelFor(tile.media, tile.media_asset_id);
              const focalInvalid = !isValidFocalPoint(tile.focal_point);
              return (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="w-6 text-center text-xs font-semibold tabular-nums text-neutral-500">
                    {index + 1}
                  </span>
                  {tileImage(tile.media) ? (
                    <img
                      src={tileImage(tile.media)!}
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
                          tiles.map((t) =>
                            t.media_asset_id === tile.media_asset_id
                              ? { ...t, focal_point: e.target.value }
                              : t,
                          ),
                        )
                      }
                      className={`w-full min-h-11 rounded-lg border bg-white px-2.5 text-sm tabular-nums text-neutral-950 focus:outline-none ${
                        focalInvalid
                          ? "border-red-500"
                          : "border-neutral-300 focus:border-neutral-950"
                      }`}
                    />
                  </div>
                  <IconButton
                    label={`Remove ${label} from the mosaic`}
                    variant="secondary"
                    className="text-red-700"
                    icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                    onClick={() =>
                      onTilesChange(tiles.filter((t) => t.media_asset_id !== tile.media_asset_id))
                    }
                  />
                </div>
              );
            }}
          />
        )}

        {canEdit && (
          <Button
            ref={addRef}
            variant="secondary"
            icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setAdding(true)}
            data-testid="homepage-mosaic-add"
          >
            Add a photo to the mosaic
          </Button>
        )}
        <PhotoPickerDialog
          api={api}
          open={adding}
          onClose={() => setAdding(false)}
          slot="homepage"
          label="A mosaic photo"
          excludeIds={usedIds}
          onPick={addTile}
          returnFocusRef={addRef}
        />
      </div>
    </section>
  );
}
