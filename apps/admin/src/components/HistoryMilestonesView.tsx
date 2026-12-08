import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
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
import type { AdminHistoryMilestone, AdminHistoryMilestoneInput } from "../types/admin";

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
  active: boolean;
}

function emptyFormState(nextSortOrder: number): MilestoneFormState {
  return {
    year_label: "",
    era_slug: "",
    stop_location: "",
    title: "",
    body: "",
    sort_order: String(nextSortOrder),
    media_id: "",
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
    active: milestone.active,
  };
}

function sortMilestones(items: AdminHistoryMilestone[]): AdminHistoryMilestone[] {
  return [...items].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

export function HistoryMilestonesView({ api }: HistoryMilestonesViewProps) {
  const [milestones, setMilestones] = useState<AdminHistoryMilestone[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<MilestoneFormState>(() => emptyFormState(10));
  const [feedback, setFeedback] = useState<{
    kind: "idle" | "saved" | "error";
    message: string;
  }>({ kind: "idle", message: "" });

  const loadMilestones = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await api.listHistoryMilestones();
      setMilestones(sortMilestones(response.history_milestones));
    } catch (err) {
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : "Unable to load history milestones right now. Please retry.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadMilestones();
  }, [loadMilestones]);

  const openCreateForm = () => {
    const maxOrder = milestones.reduce((max, item) => Math.max(max, item.sort_order), 0);
    setEditingId(null);
    setForm(emptyFormState(maxOrder + 10));
    setFormOpen(true);
    setFeedback({ kind: "idle", message: "" });
  };

  const openEditForm = (milestone: AdminHistoryMilestone) => {
    setEditingId(milestone.id);
    setForm(toFormState(milestone));
    setFormOpen(true);
    setFeedback({ kind: "idle", message: "" });
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const parsedOrder = Number.parseInt(form.sort_order, 10);
    if (!Number.isInteger(parsedOrder)) {
      setFeedback({ kind: "error", message: "Sort order must be a whole number." });
      return;
    }

    const trimmedMedia = form.media_id.trim();
    let parsedMediaId: number | null = null;
    if (trimmedMedia.length > 0) {
      const num = Number.parseInt(trimmedMedia, 10);
      if (!Number.isInteger(num) || num <= 0) {
        setFeedback({ kind: "error", message: "Media Asset ID must be a positive whole number." });
        return;
      }
      parsedMediaId = num;
    }

    const payload: AdminHistoryMilestoneInput = {
      year_label: form.year_label.trim(),
      era_slug: form.era_slug.trim().toLowerCase(),
      stop_location: form.stop_location.trim(),
      title: form.title.trim(),
      body: form.body.trim(),
      sort_order: parsedOrder,
      media_id: parsedMediaId,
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
      setFormOpen(false);
      setEditingId(null);
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError
            ? err.message
            : "Unable to save history milestone. Please check all fields and retry.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (milestone: AdminHistoryMilestone) => {
    setBusyId(milestone.id);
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

  const handleReorder = async (milestone: AdminHistoryMilestone, delta: number) => {
    const nextOrder = Math.max(0, milestone.sort_order + delta);
    setBusyId(milestone.id);
    setFeedback({ kind: "idle", message: "" });
    try {
      const res = await api.updateHistoryMilestone(milestone.id, { sort_order: nextOrder });
      setMilestones((prev) =>
        sortMilestones(
          prev.map((item) => (item.id === milestone.id ? res.history_milestone : item)),
        ),
      );
      setFeedback({
        kind: "saved",
        message: `Updated order for "${res.history_milestone.title}" to ${res.history_milestone.sort_order}.`,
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
              onClick={() => void loadMilestones()}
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

      {/* Create / Edit Form Card (expands cleanly below header controls — UI-07) */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="rounded-xl border p-6 space-y-5"
          style={{
            backgroundColor: "var(--ambros-white)",
            borderColor: "var(--ambros-hairline)",
          }}
        >
          <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
            <h3 className="text-base font-bold text-neutral-950">
              {editingId === null ? "New History Milestone" : "Edit History Milestone"}
            </h3>
            <button
              type="button"
              onClick={closeForm}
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
                placeholder="e.g. 1982"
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
                placeholder="e.g. 1982-one-million-cases"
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
                placeholder="e.g. Tamuning, Guam"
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
                placeholder="e.g. One Million Cases Distributed"
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              />
            </label>

            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Sort Order</span>
              <input
                type="number"
                required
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

            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Media Asset ID (optional)</span>
              <input
                type="text"
                inputMode="numeric"
                value={form.media_id}
                onChange={(e) => setForm((prev) => ({ ...prev, media_id: e.target.value }))}
                placeholder="Leave blank for archival plate"
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 tabular-nums"
              />
            </label>

            <label className="flex items-center gap-2.5 pt-6 text-sm font-semibold text-neutral-800">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
                className="h-4 w-4 rounded border-neutral-300"
              />
              <span>Visible on public Heritage Road Timeline</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-200 pt-4">
            <button
              type="button"
              onClick={closeForm}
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
              {saving ? "Saving…" : editingId === null ? "Create Milestone" : "Save Milestone"}
            </button>
          </div>
        </form>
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
              onClick={() => void loadMilestones()}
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
            {milestones.map((milestone) => {
              const isBusy = busyId === milestone.id;
              return (
                <li
                  key={milestone.id}
                  className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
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
                    <p className="text-[11px] font-mono text-neutral-500">{milestone.era_slug}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReorder(milestone, -5)}
                      aria-label={`Move ${milestone.title} earlier`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReorder(milestone, 5)}
                      aria-label={`Move ${milestone.title} later`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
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
                      onClick={() => void handleDelete(milestone)}
                      aria-label={`Delete ${milestone.title}`}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
