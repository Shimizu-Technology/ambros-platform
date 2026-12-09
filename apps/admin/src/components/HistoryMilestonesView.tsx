import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminHistoryMilestone,
  AdminHistoryMilestoneInput,
  AdminMediaAsset,
  AdminMilestoneMedia,
  AdminOpenPagePhoto,
} from "../types/admin";

interface HistoryMilestonesViewProps {
  api: AdminApiClient;
}

interface MilestoneFormState {
  year_label: string;
  era_slug: string;
  stop_location: string;
  title: string;
  body: string;
  sort_order: string;
  media_id: string;
  photo_media_id: string;
  facts: string;
  active: boolean;
}

const MAX_SORT_ORDER = 2_147_483_647;

function emptyFormState(nextSortOrder: number): MilestoneFormState {
  return {
    year_label: "",
    era_slug: "",
    stop_location: "",
    title: "",
    body: "",
    sort_order: String(nextSortOrder),
    media_id: "",
    photo_media_id: "",
    facts: "",
    active: true,
  };
}

function toFormState(milestone: AdminHistoryMilestone): MilestoneFormState {
  return {
    year_label: milestone.year_label,
    era_slug: milestone.era_slug,
    stop_location: milestone.stop_location,
    title: milestone.title,
    body: milestone.body,
    sort_order: String(milestone.sort_order),
    media_id: milestone.media_id === null ? "" : String(milestone.media_id),
    photo_media_id:
      milestone.photo_media_id === null || milestone.photo_media_id === undefined
        ? ""
        : String(milestone.photo_media_id),
    facts: (milestone.facts ?? []).join("\n"),
    active: milestone.active,
  };
}

function sortMilestones(items: AdminHistoryMilestone[]): AdminHistoryMilestone[] {
  return [...items].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

interface MilestoneEditorFormProps {
  mode: "create" | "edit";
  form: MilestoneFormState;
  setForm: React.Dispatch<React.SetStateAction<MilestoneFormState>>;
  mediaAssets: AdminMediaAsset[];
  mediaLoadError: string | null;
  attachedMediaFallback?: AdminMilestoneMedia | null;
  photoAssets: AdminMediaAsset[];
  attachedPhoto?: AdminOpenPagePhoto | null;
  photoLoadError?: string | null;
  onRetryPhotos?: () => void;
  saving: boolean;
  formError: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

function MilestoneEditorForm({
  mode,
  form,
  setForm,
  mediaAssets,
  mediaLoadError,
  attachedMediaFallback = null,
  photoAssets,
  attachedPhoto = null,
  photoLoadError = null,
  onRetryPhotos,
  saving,
  formError,
  onSubmit,
  onCancel,
}: MilestoneEditorFormProps) {
  const selectedId = form.media_id.trim() ? Number.parseInt(form.media_id, 10) : null;
  const matchedAsset =
    selectedId !== null ? (mediaAssets.find((asset) => asset.id === selectedId) ?? null) : null;
  const fallbackAsset =
    selectedId !== null && !matchedAsset && attachedMediaFallback?.id === selectedId
      ? attachedMediaFallback
      : null;

  const previewMedia = matchedAsset
    ? {
        id: matchedAsset.id,
        url: matchedAsset.public_url ?? matchedAsset.url,
        alt_text: matchedAsset.alt_text,
        object_key: matchedAsset.object_key,
        usage_scope: matchedAsset.usage_scope,
      }
    : fallbackAsset
      ? {
          id: fallbackAsset.id,
          url: fallbackAsset.url,
          alt_text: fallbackAsset.alt_text,
          object_key: fallbackAsset.object_key,
          usage_scope: fallbackAsset.usage_scope,
        }
      : null;

  return (
    <form
      onSubmit={onSubmit}
      data-testid={mode === "create" ? "create-milestone-form" : "inline-edit-milestone-form"}
      className={
        mode === "create"
          ? "rounded-xl border p-6 space-y-5"
          : "mt-4 rounded-xl border border-neutral-200 bg-neutral-50/80 p-5 space-y-5"
      }
      style={
        mode === "create"
          ? {
              backgroundColor: "var(--ambros-white)",
              borderColor: "var(--ambros-hairline)",
            }
          : undefined
      }
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h3 className="text-base font-bold text-neutral-950">
          {mode === "create" ? "New History Milestone" : "Edit History Milestone"}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close milestone form"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Year Label</span>
          <input
            type="text"
            required
            value={form.year_label}
            onChange={(e) => setForm((prev) => ({ ...prev, year_label: e.target.value }))}
            placeholder="e.g. 1980"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Era Slug</span>
          <input
            type="text"
            required
            value={form.era_slug}
            onChange={(e) => setForm((prev) => ({ ...prev, era_slug: e.target.value }))}
            placeholder="e.g. 1980-regional-hub"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Stop Location</span>
          <input
            type="text"
            required
            value={form.stop_location}
            onChange={(e) => setForm((prev) => ({ ...prev, stop_location: e.target.value }))}
            placeholder="e.g. Island Hub B"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm sm:col-span-2">
          <span className="font-semibold text-neutral-800">Title</span>
          <input
            type="text"
            required
            value={form.title}
            onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
            placeholder="Concise milestone headline"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Sort Order</span>
          <input
            type="number"
            required
            min={0}
            max={MAX_SORT_ORDER}
            value={form.sort_order}
            onChange={(e) => setForm((prev) => ({ ...prev, sort_order: e.target.value }))}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 tabular-nums"
          />
        </label>

        <label className="space-y-1.5 text-sm sm:col-span-2 lg:col-span-3">
          <span className="font-semibold text-neutral-800">Story Body</span>
          <textarea
            rows={3}
            required
            value={form.body}
            onChange={(e) => setForm((prev) => ({ ...prev, body: e.target.value }))}
            placeholder="Concise public historical summary for this route stop."
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        {/* Real Open-Corporate Media Asset Picker */}
        <div className="space-y-2 text-sm sm:col-span-2">
          <label className="block space-y-1.5">
            <span className="font-semibold text-neutral-800">
              Open-Corporate Media Asset (optional)
            </span>
            <select
              aria-label="Open-Corporate Media Asset"
              value={form.media_id}
              onChange={(e) => setForm((prev) => ({ ...prev, media_id: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            >
              <option value="">No media (use archival plate)</option>
              {fallbackAsset && (
                <option value={String(fallbackAsset.id)}>
                  {fallbackAsset.alt_text} ({fallbackAsset.usage_scope} · {fallbackAsset.object_key}
                  )
                </option>
              )}
              {mediaAssets.map((asset) => (
                <option key={asset.id} value={String(asset.id)}>
                  {asset.alt_text} ({asset.usage_scope} · {asset.object_key})
                </option>
              ))}
            </select>
          </label>

          {mediaLoadError && (
            <p className="text-xs text-amber-800">
              Could not load eligible media library ({mediaLoadError}). You can still save without
              changing media.
            </p>
          )}

          {previewMedia && (
            <div
              data-testid="selected-media-preview"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                {previewMedia.url ? (
                  <img
                    src={previewMedia.url}
                    alt={previewMedia.alt_text}
                    className="h-12 w-16 shrink-0 rounded border border-neutral-200 object-cover bg-neutral-100"
                  />
                ) : (
                  <div
                    className="flex h-12 w-16 shrink-0 items-center justify-center rounded border border-neutral-200 bg-neutral-100 text-neutral-500"
                    aria-hidden="true"
                  >
                    <ImageIcon className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-neutral-900">
                    {previewMedia.alt_text}
                  </p>
                  <p className="truncate text-[11px] font-mono text-neutral-500">
                    {previewMedia.usage_scope} · {previewMedia.object_key}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, media_id: "" }))}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear media
              </button>
            </div>
          )}
        </div>

        {/* p1.14 small milestone photo: open-safe media only (the API refuses anything else). */}
        <div className="space-y-2 text-sm sm:col-span-2">
          <label className="block space-y-1.5">
            <span className="font-semibold text-neutral-800">
              Small milestone photo (open-safe only, optional)
            </span>
            <select
              aria-label="Small milestone photo"
              value={form.photo_media_id}
              onChange={(e) => setForm((prev) => ({ ...prev, photo_media_id: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            >
              <option value="">No milestone photo</option>
              {attachedPhoto && !photoAssets.some((asset) => asset.id === attachedPhoto.id) ? (
                <option value={String(attachedPhoto.id)}>
                  {attachedPhoto.alt_text} (attached
                  {attachedPhoto.open_page_safe ? "" : ", hidden: no longer open-safe"})
                </option>
              ) : null}
              {photoAssets.map((asset) => (
                <option key={asset.id} value={String(asset.id)}>
                  {asset.alt_text} ({asset.object_key})
                </option>
              ))}
            </select>
          </label>
          {photoLoadError ? (
            <p
              className="flex flex-wrap items-center gap-2 text-xs text-amber-800"
              data-testid="milestone-photo-load-error"
            >
              <span>Could not load open-safe photos ({photoLoadError}). Your draft is kept.</span>
              {onRetryPhotos ? (
                <button
                  type="button"
                  onClick={onRetryPhotos}
                  className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3 font-semibold text-neutral-800"
                >
                  Retry photos
                </button>
              ) : null}
            </p>
          ) : null}
          {attachedPhoto && !attachedPhoto.open_page_safe ? (
            <p className="text-xs text-amber-800" data-testid="milestone-photo-warning">
              The attached photo is hidden on the public site (
              {attachedPhoto.open_page_refusal_reasons.join(", ")}).
            </p>
          ) : null}
        </div>

        <label className="space-y-1.5 text-sm sm:col-span-2 lg:col-span-3">
          <span className="font-semibold text-neutral-800">
            Verified facts (one per line, up to 3, shown on company stops)
          </span>
          <textarea
            rows={3}
            value={form.facts}
            onChange={(e) => setForm((prev) => ({ ...prev, facts: e.target.value }))}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="flex items-center gap-2.5 pt-2 sm:pt-6 text-sm font-semibold text-neutral-800">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
            className="h-4 w-4 rounded border-neutral-300"
          />
          <span>Visible on public Heritage Road Timeline</span>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
        <div className="min-w-0 flex-1" aria-live="polite">
          {formError && (
            <div
              role="alert"
              data-testid="milestone-form-error"
              className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97] disabled:opacity-60"
            style={{ backgroundColor: "var(--ambros-crimson)" }}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? "Saving…" : mode === "create" ? "Create Milestone" : "Save Milestone"}
          </button>
        </div>
      </div>
    </form>
  );
}

export function HistoryMilestonesView({ api }: HistoryMilestonesViewProps) {
  const [milestones, setMilestones] = useState<AdminHistoryMilestone[]>([]);
  const [mediaAssets, setMediaAssets] = useState<AdminMediaAsset[]>([]);
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const [photoAssets, setPhotoAssets] = useState<AdminMediaAsset[]>([]);
  const [photoLoadError, setPhotoLoadError] = useState<string | null>(null);

  const loadPhotos = useCallback(async () => {
    try {
      const res = await api.listMediaAssets({ eligibleFor: "open_page" });
      setPhotoAssets(res.media_assets);
      setPhotoLoadError(null);
    } catch (err) {
      setPhotoLoadError(err instanceof AdminApiError ? err.message : "Photo library unavailable.");
    }
  }, [api]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [form, setForm] = useState<MilestoneFormState>(() => emptyFormState(10));
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "idle" | "saved" | "error";
    message: string;
  }>({ kind: "idle", message: "" });

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setMediaLoadError(null);

    const [milestonesResult, mediaResult, photoResult] = await Promise.allSettled([
      api.listHistoryMilestones(),
      api.listMediaAssets({ eligibleFor: "open_corporate" }),
      api.listMediaAssets({ eligibleFor: "open_page" }),
    ]);
    if (photoResult.status === "fulfilled") {
      setPhotoAssets(photoResult.value.media_assets);
      setPhotoLoadError(null);
    } else {
      const err = photoResult.reason;
      setPhotoLoadError(err instanceof AdminApiError ? err.message : "Photo library unavailable.");
    }

    if (milestonesResult.status === "fulfilled") {
      setMilestones(sortMilestones(milestonesResult.value.history_milestones));
    } else {
      const err = milestonesResult.reason;
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to load history milestones right now. Please retry.",
      );
    }

    if (mediaResult.status === "fulfilled") {
      setMediaAssets(mediaResult.value.media_assets);
    } else {
      const err = mediaResult.reason;
      setMediaLoadError(
        err instanceof AdminApiError ? err.message : "Media library unavailable right now.",
      );
    }

    setLoading(false);
  }, [api]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreateForm = () => {
    const maxOrder = milestones.reduce((max, item) => Math.max(max, item.sort_order), 0);
    setEditingId(null);
    setConfirmDeleteId(null);
    setForm(emptyFormState(maxOrder + 10));
    setFormError(null);
    setCreateFormOpen(true);
    setFeedback({ kind: "idle", message: "" });
  };

  const openEditForm = (milestone: AdminHistoryMilestone) => {
    setCreateFormOpen(false);
    setConfirmDeleteId(null);
    setEditingId(milestone.id);
    setForm(toFormState(milestone));
    setFormError(null);
    setFeedback({ kind: "idle", message: "" });
  };

  const closeForm = () => {
    setCreateFormOpen(false);
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const parsedOrder = Number.parseInt(form.sort_order, 10);
    if (!Number.isInteger(parsedOrder) || parsedOrder < 0 || parsedOrder > MAX_SORT_ORDER) {
      setFormError(`Sort order must be a whole number between 0 and ${MAX_SORT_ORDER}.`);
      return;
    }

    const trimmedMedia = form.media_id.trim();
    let parsedMediaId: number | null = null;
    if (trimmedMedia.length > 0) {
      const num = Number.parseInt(trimmedMedia, 10);
      if (!Number.isInteger(num) || num <= 0) {
        setFormError("Selected media asset is invalid.");
        return;
      }
      parsedMediaId = num;
    }

    const facts = form.facts
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (facts.length > 3) {
      setFormError("Add at most three facts (one per line).");
      return;
    }
    const parsedPhotoId = form.photo_media_id.trim()
      ? Number.parseInt(form.photo_media_id, 10)
      : null;

    const payload: AdminHistoryMilestoneInput = {
      year_label: form.year_label.trim(),
      era_slug: form.era_slug.trim().toLowerCase(),
      stop_location: form.stop_location.trim(),
      title: form.title.trim(),
      body: form.body.trim(),
      sort_order: parsedOrder,
      media_id: parsedMediaId,
      photo_media_id: parsedPhotoId,
      facts,
      active: form.active,
    };

    setSaving(true);
    setFeedback({ kind: "idle", message: "" });

    try {
      if (editingId === null) {
        const res = await api.createHistoryMilestone(payload);
        setMilestones((prev) => sortMilestones([...prev, res.history_milestone]));
        setFeedback({
          kind: "saved",
          message: `Created milestone "${res.history_milestone.title}" and recorded in the audit log.`,
        });
      } else {
        const res = await api.updateHistoryMilestone(editingId, payload);
        setMilestones((prev) =>
          sortMilestones(
            prev.map((item) => (item.id === editingId ? res.history_milestone : item)),
          ),
        );
        setFeedback({
          kind: "saved",
          message: `Updated milestone "${res.history_milestone.title}" and recorded in the audit log.`,
        });
      }
      closeForm();
    } catch (err) {
      setFormError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to save history milestone. Please check all fields and retry.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (milestone: AdminHistoryMilestone) => {
    setBusyId(milestone.id);
    setConfirmDeleteId(null);
    setFeedback({ kind: "idle", message: "" });
    try {
      const res = await api.updateHistoryMilestone(milestone.id, { active: !milestone.active });
      setMilestones((prev) =>
        sortMilestones(
          prev.map((item) => (item.id === milestone.id ? res.history_milestone : item)),
        ),
      );
      setFeedback({
        kind: "saved",
        message: res.history_milestone.active
          ? `Published "${res.history_milestone.title}" on the public timeline.`
          : `Hidden "${res.history_milestone.title}" from the public timeline.`,
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError
            ? err.message
            : "Unable to update milestone visibility right now.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, direction: "earlier" | "later") => {
    const neighborIndex = direction === "earlier" ? index - 1 : index + 1;
    const current = milestones[index];
    const neighbor = milestones[neighborIndex];
    if (!current || !neighbor) return;

    setBusyId(current.id);
    setConfirmDeleteId(null);
    setFeedback({ kind: "idle", message: "" });

    try {
      const updates = new Map<number, AdminHistoryMilestone>();

      if (current.sort_order !== neighbor.sort_order) {
        const [updatedCurrent, updatedNeighbor] = await Promise.all([
          api.updateHistoryMilestone(current.id, { sort_order: neighbor.sort_order }),
          api.updateHistoryMilestone(neighbor.id, { sort_order: current.sort_order }),
        ]);
        updates.set(current.id, updatedCurrent.history_milestone);
        updates.set(neighbor.id, updatedNeighbor.history_milestone);
      } else {
        // Equal sort_order tie: swap positions and normalize distinct 10-spaced sort orders.
        const swapped = [...milestones];
        swapped[index] = neighbor;
        swapped[neighborIndex] = current;

        const changedTargets = swapped
          .map((item, position) => ({ item, targetOrder: (position + 1) * 10 }))
          .filter(({ item, targetOrder }) => item.sort_order !== targetOrder);

        const responses = await Promise.all(
          changedTargets.map(({ item, targetOrder }) =>
            api.updateHistoryMilestone(item.id, { sort_order: targetOrder }),
          ),
        );
        for (const res of responses) {
          updates.set(res.history_milestone.id, res.history_milestone);
        }
      }

      setMilestones((prev) => sortMilestones(prev.map((item) => updates.get(item.id) ?? item)));
      setFeedback({
        kind: "saved",
        message: `Moved "${current.title}" ${direction} in the timeline order.`,
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError ? err.message : "Unable to reorder milestone right now.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (milestone: AdminHistoryMilestone) => {
    setBusyId(milestone.id);
    setFeedback({ kind: "idle", message: "" });
    try {
      await api.deleteHistoryMilestone(milestone.id);
      setMilestones((prev) => prev.filter((item) => item.id !== milestone.id));
      setConfirmDeleteId(null);
      if (editingId === milestone.id) {
        closeForm();
      }
      setFeedback({
        kind: "saved",
        message: `Deleted milestone "${milestone.title}" and recorded in the audit log.`,
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError ? err.message : "Unable to delete milestone right now.",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-6" aria-labelledby="history-milestones-heading">
      {/* Header Card */}
      <div
        className="rounded-xl border p-6 space-y-4"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="history-milestones-heading"
              className="text-xl font-bold tracking-tight text-neutral-950"
            >
              Heritage Road Timeline Milestones
            </h2>
            <p className="text-sm text-neutral-600">
              Manage the route stops shown on the Ambros Inc. homepage and About page. Only
              non-alcohol open or archival corporate media assets may be attached.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50 transition-transform duration-150 active:scale-[0.97]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97]"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Milestone
            </button>
          </div>
        </div>

        {/* Reserved-height feedback slot so status notices never shift controls (UI-07) */}
        <div className="min-h-[44px] flex items-center" aria-live="polite">
          {feedback.kind === "saved" && (
            <div className="flex w-full items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{feedback.message}</span>
            </div>
          )}
          {feedback.kind === "error" && (
            <div className="flex w-full items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-900">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{feedback.message}</span>
            </div>
          )}
        </div>
      </div>

      {/* Create Form Card (opens directly below Add Milestone button — UI-07) */}
      {createFormOpen && editingId === null && (
        <MilestoneEditorForm
          mode="create"
          form={form}
          setForm={setForm}
          mediaAssets={mediaAssets}
          mediaLoadError={mediaLoadError}
          photoAssets={photoAssets}
          photoLoadError={photoLoadError}
          onRetryPhotos={() => void loadPhotos()}
          saving={saving}
          formError={formError}
          onSubmit={(e) => void handleSubmit(e)}
          onCancel={closeForm}
        />
      )}

      {/* Milestones List */}
      <div
        className="rounded-xl border overflow-hidden"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        {loading ? (
          <div className="p-8 text-center text-sm text-neutral-600">
            Loading heritage milestones…
          </div>
        ) : loadError ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-red-800">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              Retry
            </button>
          </div>
        ) : milestones.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-neutral-900">No history milestones yet</p>
            <p className="text-sm text-neutral-600">
              Add your first route stop to populate the Ambros Heritage Road Timeline.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200 m-0 p-0 list-none">
            {milestones.map((milestone, index) => {
              const isBusy = busyId !== null;
              const isFirst = index === 0;
              const isLast = index === milestones.length - 1;
              const isEditing = editingId === milestone.id;
              const isConfirmingDelete = confirmDeleteId === milestone.id;

              return (
                <li
                  key={milestone.id}
                  data-testid={`milestone-row-${milestone.id}`}
                  className="p-5"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      {milestone.media?.url && (
                        <img
                          src={milestone.media.url}
                          alt={milestone.media.alt_text}
                          className="h-14 w-20 shrink-0 rounded border border-neutral-200 object-cover bg-neutral-100"
                        />
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex rounded bg-neutral-950 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-white tabular-nums">
                            {milestone.year_label}
                          </span>
                          <span className="text-xs font-medium text-neutral-600">
                            {milestone.stop_location}
                          </span>
                          <span className="text-xs text-neutral-500 tabular-nums">
                            Order: {milestone.sort_order}
                          </span>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              milestone.active
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                : "bg-neutral-100 text-neutral-600 border border-neutral-200"
                            }`}
                          >
                            {milestone.active ? "Active" : "Hidden"}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-neutral-950">{milestone.title}</p>
                        <p className="text-xs text-neutral-600 line-clamp-2">{milestone.body}</p>
                        <p className="text-[11px] font-mono text-neutral-500">
                          {milestone.era_slug}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy || isFirst}
                        onClick={() => void handleMove(index, "earlier")}
                        aria-label={`Move ${milestone.title} earlier`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || isLast}
                        onClick={() => void handleMove(index, "later")}
                        aria-label={`Move ${milestone.title} later`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleActive(milestone)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        {milestone.active ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            Hide
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Activate
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditForm(milestone)}
                        aria-label={`Edit ${milestone.title}`}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteId(isConfirmingDelete ? null : milestone.id);
                          if (editingId === milestone.id) {
                            closeForm();
                          }
                        }}
                        aria-label={`Delete ${milestone.title}`}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Inline Delete Confirmation Bar (no window.confirm — UI-07) */}
                  {isConfirmingDelete && (
                    <div
                      data-testid={`delete-confirm-${milestone.id}`}
                      role="region"
                      aria-label={`Confirm deletion of ${milestone.title}`}
                      className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3"
                    >
                      <p className="text-xs font-semibold text-red-900">
                        Delete this milestone? This removes &ldquo;{milestone.title}&rdquo; from the
                        timeline and records the deletion in the audit log.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(milestone)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Confirm delete
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Edit Form directly beneath this milestone row (UI-07) */}
                  {isEditing && (
                    <MilestoneEditorForm
                      mode="edit"
                      form={form}
                      setForm={setForm}
                      mediaAssets={mediaAssets}
                      mediaLoadError={mediaLoadError}
                      attachedMediaFallback={milestone.media}
                      photoAssets={photoAssets}
                      attachedPhoto={milestone.photo ?? null}
                      photoLoadError={photoLoadError}
                      onRetryPhotos={() => void loadPhotos()}
                      saving={saving}
                      formError={formError}
                      onSubmit={(e) => void handleSubmit(e)}
                      onCancel={closeForm}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
