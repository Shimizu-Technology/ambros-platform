import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import { applyOrder, ConfirmDialog, ReorderableList, useReplyOrder } from "../ui";
import type {
  AdminHistoryMilestone,
  AdminHistoryMilestoneInput,
  AdminMeResponse,
  AdminOpenPagePhoto,
  HistoryMapStop,
} from "../types/admin";
import { useUnsavedChangesWarning } from "../ui/useUnsavedChanges";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker } from "./PhotoPicker";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

interface HistoryMilestonesViewProps {
  api: AdminApiClient;
  /** /admin/me permissions; reordering needs ambros.history manage. */
  me?: Pick<AdminMeResponse, "permissions">;
}

interface MilestoneFormState {
  year_label: string;
  stop_location: string;
  title: string;
  body: string;
  media_id: number | null;
  photo_media_id: number | null;
  facts: string;
  /** "" is "Not on the map". */
  map_stop: HistoryMapStop | "";
  big_number: string;
  big_number_caption: string;
  active: boolean;
}

/**
 * Where a stop can light up on the History map (HistoryMilestone::MAP_STOPS on the API), in the
 * order the road travels. The public map draws each one.
 */
const MAP_STOP_OPTIONS: { value: HistoryMapStop | ""; label: string }[] = [
  { value: "", label: "Not on the map" },
  { value: "east_hagatna", label: "Guam: East Hagåtña (the first home, 1949)" },
  { value: "asan", label: "Guam: Asan" },
  { value: "tamuning", label: "Guam: Ypao Road, Tamuning" },
  { value: "anigua", label: "Guam: Anigua" },
  { value: "harmon", label: "Guam: Harmon headquarters" },
  { value: "guam_island_wide", label: "Guam: the whole island" },
  { value: "micronesia", label: "Guam, with shipping to Micronesia (FSM and Marshall Islands)" },
  { value: "saipan", label: "Saipan (MarPac)" },
  { value: "palau", label: "Palau (Shimbros)" },
  { value: "american_samoa", label: "American Samoa (SoPac)" },
  { value: "harmon_american_samoa", label: "Harmon headquarters and American Samoa" },
  { value: "all_islands", label: "All four islands" },
];

function mapStopLabel(value: HistoryMapStop | null | undefined): string {
  return MAP_STOP_OPTIONS.find((option) => option.value === (value ?? ""))?.label ?? "";
}

function emptyFormState(): MilestoneFormState {
  return {
    year_label: "",
    stop_location: "",
    title: "",
    body: "",
    media_id: null,
    photo_media_id: null,
    facts: "",
    map_stop: "",
    big_number: "",
    big_number_caption: "",
    active: true,
  };
}

function toFormState(milestone: AdminHistoryMilestone): MilestoneFormState {
  return {
    year_label: milestone.year_label,
    stop_location: milestone.stop_location,
    title: milestone.title,
    body: milestone.body,
    media_id: milestone.media_id,
    photo_media_id: milestone.photo_media_id ?? null,
    facts: (milestone.facts ?? []).join("\n"),
    map_stop: milestone.map_stop ?? "",
    big_number: milestone.big_number ?? "",
    big_number_caption: milestone.big_number_caption ?? "",
    active: milestone.active,
  };
}

function sortMilestones(items: AdminHistoryMilestone[]): AdminHistoryMilestone[] {
  return [...items].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

interface MilestoneEditorFormProps {
  api: AdminApiClient;
  mode: "create" | "edit";
  form: MilestoneFormState;
  setForm: React.Dispatch<React.SetStateAction<MilestoneFormState>>;
  attachedPhoto?: AdminOpenPagePhoto | null;
  saving: boolean;
  /** True while a move is out: Save waits, but keeps its own label. */
  waiting?: boolean;
  formError: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  /** Which milestone the form is editing ("new" for a new one), for its photo fields. */
  recordKey: number | string;
}

function MilestoneEditorForm({
  api,
  mode,
  form,
  setForm,
  attachedPhoto = null,
  saving,
  waiting = false,
  formError,
  onSubmit,
  onCancel,
  recordKey,
}: MilestoneEditorFormProps) {
  // The milestone's photos: Save waits while a new one uploads or is checked (slice M-Q1).
  const photoHold = usePhotoSaveHold();
  return (
    <form
      onSubmit={(event) => {
        if (photoHold.holding) {
          event.preventDefault();
          return;
        }
        onSubmit(event);
      }}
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
        <h2 className="text-base font-bold text-neutral-950">
          {mode === "create" ? "New History Milestone" : "Edit History Milestone"}
        </h2>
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
          <span className="font-semibold text-neutral-800">Year</span>
          <input
            type="text"
            required
            value={form.year_label}
            onChange={(e) => setForm((prev) => ({ ...prev, year_label: e.target.value }))}
            placeholder="e.g. 1980, or 1977–1983"
            className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Place</span>
          <input
            type="text"
            required
            value={form.stop_location}
            onChange={(e) => setForm((prev) => ({ ...prev, stop_location: e.target.value }))}
            placeholder="e.g. Dededo, Guam"
            className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <div className="space-y-1.5 text-sm">
          <label htmlFor={`milestone-map-stop-${recordKey}`} className="block">
            <span className="font-semibold text-neutral-800">Where it is on the map</span>
          </label>
          <select
            id={`milestone-map-stop-${recordKey}`}
            aria-describedby={`milestone-map-stop-help-${recordKey}`}
            value={form.map_stop}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, map_stop: e.target.value as HistoryMapStop | "" }))
            }
            className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            data-testid="milestone-map-stop"
          >
            {MAP_STOP_OPTIONS.map((option) => (
              <option key={option.value || "none"} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p
            id={`milestone-map-stop-help-${recordKey}`}
            className="m-0 text-xs font-normal text-neutral-600"
          >
            The map on the History section lights up this place when visitors reach this stop.
          </p>
        </div>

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
          <span className="font-semibold text-neutral-800">Big number (optional)</span>
          <input
            type="text"
            maxLength={16}
            value={form.big_number}
            onChange={(e) => setForm((prev) => ({ ...prev, big_number: e.target.value }))}
            placeholder="e.g. 500"
            className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
          <span className="block text-xs font-normal text-neutral-600">
            Shown large on the stop’s card. Leave empty to show the year.
          </span>
        </label>

        <label className="space-y-1.5 text-sm sm:col-span-2">
          <span className="font-semibold text-neutral-800">Words under the big number</span>
          <input
            type="text"
            maxLength={120}
            value={form.big_number_caption}
            onChange={(e) => setForm((prev) => ({ ...prev, big_number_caption: e.target.value }))}
            disabled={!form.big_number.trim()}
            placeholder="e.g. cases in the first shipment, sold out in two days"
            className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 disabled:bg-neutral-50 disabled:text-neutral-500"
          />
          {!form.big_number.trim() ? (
            <span className="block text-xs font-normal text-neutral-600">
              Add a big number first. Without one, the card shows the year and title.
            </span>
          ) : null}
        </label>

        <label className="space-y-1.5 text-sm sm:col-span-2 lg:col-span-3">
          <span className="font-semibold text-neutral-800">Story</span>
          <textarea
            rows={3}
            required
            value={form.body}
            onChange={(e) => setForm((prev) => ({ ...prev, body: e.target.value }))}
            placeholder="Concise public historical summary for this route stop."
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <div className="sm:col-span-2">
          <PhotoPicker
            api={api}
            slot="history"
            label="Main photo"
            help="Optional. Without one, the stop shows the archival plate."
            noneText="No photo (the archival plate shows)"
            value={form.media_id}
            onChange={(id) => setForm((prev) => ({ ...prev, media_id: id }))}
            recordKey={recordKey}
            onCheckingChange={photoHold.track("main")}
            testId="history-main-photo"
            altHint={nameHint(form.title)}
          />
        </div>

        {/* p1.14 small milestone photo: open-safe media only (the API refuses anything else). */}
        <div className="space-y-2 text-sm sm:col-span-2">
          <PhotoPicker
            api={api}
            slot="history_photo"
            label="Small milestone photo"
            help="Optional. Only photos that are safe for open pages."
            noneText="No milestone photo"
            value={form.photo_media_id}
            onChange={(id) => setForm((prev) => ({ ...prev, photo_media_id: id }))}
            recordKey={recordKey}
            onCheckingChange={photoHold.track("small")}
            testId="history-small-photo"
            altHint={nameHint(form.title)}
          />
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
          <PhotoSaveHoldNote reason={photoHold.reason} />
          <button
            type="submit"
            disabled={saving || waiting || photoHold.holding}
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

export function HistoryMilestonesView({ api, me }: HistoryMilestonesViewProps) {
  const canManage = !me?.permissions || canAny(me, "ambros.history", "manage");
  const [milestones, setMilestones] = useState<AdminHistoryMilestone[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  // Late replies never overwrite newer changes (one rule for every list screen).
  const replies = useReplyOrder();
  // True while a move (one reorder request) is out.
  const [reordering, setReordering] = useState(false);
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  // Counts new drafts (see openCreateForm).
  const [draftCount, setDraftCount] = useState(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [form, setForm] = useState<MilestoneFormState>(emptyFormState);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "idle" | "saved" | "error";
    message: string;
  }>({ kind: "idle", message: "" });

  // An open form with changes asks before the screen or tab closes.
  const editingMilestone =
    editingId === null ? null : (milestones.find((m) => m.id === editingId) ?? null);
  const formBaseline = createFormOpen
    ? emptyFormState()
    : editingMilestone
      ? toFormState(editingMilestone)
      : null;
  const dirty = formBaseline !== null && JSON.stringify(form) !== JSON.stringify(formBaseline);
  useUnsavedChangesWarning(dirty);
  // Add, Edit on another stop and Cancel ask first when the open form has changes.
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const whenFormClean = (action: () => void) => {
    if (dirty) setPendingLeave(() => action);
    else action();
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    const result = await replies.loadLatest("*", () => api.listHistoryMilestones());
    // A newer load owns the list (and its loading state).
    if (result === null) return;
    if (result.ok) {
      setMilestones(sortMilestones(result.value.history_milestones));
    } else {
      const err = result.error;
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to load history milestones right now. Please retry.",
      );
    }
    setLoading(false);
  }, [api, replies]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // A new stop goes to the end of the timeline (the API places it); staff reorder with the arrows.
  // After a list_changed answer: reload only the list, without the loading state, so the
  // conflict message and the rest of the screen stay up. A
  // failed reload is reported by the list.
  const refreshMilestones = useCallback(
    () =>
      replies.refreshLatest(
        "list",
        () => api.listHistoryMilestones(),
        (res) => setMilestones(sortMilestones(res.history_milestones)),
      ),
    [api, replies],
  );

  const openCreateForm = () => {
    // A new draft is a new record to its photo fields: a photo still uploading for the last one
    // never fills it.
    setDraftCount((n) => n + 1);
    setEditingId(null);
    setConfirmDeleteId(null);
    setForm(emptyFormState());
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
    // A save waits for a move in flight (and moves wait for a save: the list is locked), so
    // neither reply can put back an older order.
    if (reordering) return;
    setFormError(null);

    const parsedMediaId = form.media_id;

    const facts = form.facts
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (facts.length > 3) {
      setFormError("Add at most three facts (one per line).");
      return;
    }
    const parsedPhotoId = form.photo_media_id;

    // The era slug is made by the API from the year and title (and never changes after that).
    const payload: AdminHistoryMilestoneInput = {
      year_label: form.year_label.trim(),
      stop_location: form.stop_location.trim(),
      title: form.title.trim(),
      body: form.body.trim(),
      media_id: parsedMediaId,
      photo_media_id: parsedPhotoId,
      facts,
      map_stop: form.map_stop || null,
      big_number: form.big_number.trim() || null,
      // A caption only travels with a big number, so clearing the number clears it too.
      big_number_caption: (form.big_number.trim() && form.big_number_caption.trim()) || null,
      active: form.active,
    };

    setSaving(true);
    setFeedback({ kind: "idle", message: "" });

    // Only a request that is really sent takes a ticket (validation above may stop here).
    replies.begin("write");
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
    replies.begin("write");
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

  // One request per move (admin UX slice 1d); the API refuses a stale list with list_changed.
  // While a move is out, Hide, Edit and Delete wait; while one of those is out, moves wait (the
  // list is locked), so a reply can never put back a stale order or a stale Active/Hidden.
  const saveOrder = async (ids: number[], previousIds: number[]) => {
    setConfirmDeleteId(null);
    setFeedback({ kind: "idle", message: "" });
    setReordering(true);
    const ticket = replies.begin("order");
    try {
      const res = await api.reorderHistoryMilestones(ids, previousIds);
      if (!replies.isCurrent(ticket)) return;
      const saved = new Map(res.history_milestones.map((m) => [m.id, m.sort_order]));
      setMilestones((prev) =>
        applyOrder(
          prev,
          res.history_milestones.map((m) => m.id),
          (m) => m.id,
          (m) => ({ ...m, sort_order: saved.get(m.id) ?? m.sort_order }),
        ),
      );
    } finally {
      setReordering(false);
    }
  };

  const handleDelete = async (milestone: AdminHistoryMilestone) => {
    replies.begin("write");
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
    <section className="space-y-6">
      <ScreenHeader section="history" />
      {/* Toolbar card */}
      <div
        className="rounded-xl border p-6 space-y-4"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <p className="max-w-prose text-sm text-neutral-600">
            Only open or archival company photos with no alcohol can be attached.
          </p>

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
              onClick={() => whenFormClean(openCreateForm)}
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
          api={api}
          mode="create"
          recordKey={`new-${draftCount}`}
          form={form}
          setForm={setForm}
          saving={saving}
          waiting={reordering}
          formError={formError}
          onSubmit={(e) => void handleSubmit(e)}
          onCancel={() => whenFormClean(closeForm)}
        />
      )}

      {/* Milestones List */}
      {loading || loadError ? (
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
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          {canManage && milestones.length > 1 ? (
            <p className="text-sm text-neutral-600">
              The timeline shows stops in this order. Use the arrows to move one; each change saves
              right away.
            </p>
          ) : null}
          <ReorderableList
            items={milestones}
            getId={(milestone) => milestone.id}
            getLabel={(milestone) => milestone.title}
            label="Timeline order"
            canReorder={canManage}
            locked={busyId !== null || saving}
            onReorder={saveOrder}
            onListChanged={refreshMilestones}
            emptyState={
              <div
                className="rounded-xl border p-8 text-center space-y-2"
                style={{
                  backgroundColor: "var(--ambros-white)",
                  borderColor: "var(--ambros-hairline)",
                }}
              >
                <p className="text-sm font-semibold text-neutral-900">No history milestones yet</p>
                <p className="text-sm text-neutral-600">
                  Add your first route stop to populate the Ambros Heritage Road Timeline.
                </p>
              </div>
            }
            itemTestId={(milestone) => `milestone-row-${milestone.id}`}
            renderItem={(milestone) => {
              const isBusy = busyId !== null || reordering;
              const isConfirmingDelete = confirmDeleteId === milestone.id;
              return (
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
                      <p
                        className="text-xs text-neutral-600"
                        data-testid={`milestone-map-${milestone.id}`}
                      >
                        On the map: {mapStopLabel(milestone.map_stop)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
                      onClick={() => whenFormClean(() => openEditForm(milestone))}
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
                        if (editingId === milestone.id) {
                          whenFormClean(() => {
                            closeForm();
                            setConfirmDeleteId(milestone.id);
                          });
                          return;
                        }
                        setConfirmDeleteId(isConfirmingDelete ? null : milestone.id);
                      }}
                      aria-label={`Delete ${milestone.title}`}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            }}
            renderBelow={(milestone) => {
              const isBusy = busyId !== null || reordering;
              const isEditing = editingId === milestone.id;
              const isConfirmingDelete = confirmDeleteId === milestone.id;
              if (!isEditing && !isConfirmingDelete) return null;
              return (
                <div className="px-5 pb-5">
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
                      api={api}
                      mode="edit"
                      recordKey={milestone.id}
                      form={form}
                      setForm={setForm}
                      attachedPhoto={milestone.photo ?? null}
                      saving={saving}
                      waiting={reordering}
                      formError={formError}
                      onSubmit={(e) => void handleSubmit(e)}
                      onCancel={() => whenFormClean(closeForm)}
                    />
                  )}
                </div>
              );
            }}
          />
        </div>
      )}
      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        message="Your changes to this history stop haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingLeave(null)}
        onConfirm={() => {
          const next = pendingLeave;
          setPendingLeave(null);
          next?.();
        }}
      />
    </section>
  );
}
