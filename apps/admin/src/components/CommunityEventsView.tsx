import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarDays, HeartHandshake, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminCommunityInitiative,
  AdminCuratedEvent,
  BranchRef,
  EventSiteScope,
  EventSourceKind,
} from "../types/admin";

interface CommunityEventsViewProps {
  api: AdminApiClient;
}

type ActiveTab = "initiatives" | "events";

interface InitiativeFormState {
  id: number | null;
  slug: string;
  title: string;
  metric_highlight: string;
  body: string;
  sort_order: string;
  active: boolean;
}

interface EventFormState {
  id: number | null;
  slug: string;
  title: string;
  site_scope: EventSiteScope;
  timezone: string;
  starts_at: string;
  ends_at: string;
  venue: string;
  summary: string;
  rules_pdf_url: string;
  partner_link_url: string;
  source_kind: EventSourceKind;
  age_gate_21: boolean;
  branch_id: string;
  active: boolean;
}

const EMPTY_INITIATIVE_FORM: InitiativeFormState = {
  id: null,
  slug: "",
  title: "",
  metric_highlight: "",
  body: "",
  sort_order: "10",
  active: true,
};

const EMPTY_EVENT_FORM: EventFormState = {
  id: null,
  slug: "",
  title: "",
  site_scope: "ambros",
  timezone: "Pacific/Guam",
  starts_at: "2027-08-15T18:00",
  ends_at: "",
  venue: "",
  summary: "",
  rules_pdf_url: "",
  partner_link_url: "",
  source_kind: "curated",
  age_gate_21: false,
  branch_id: "",
  active: true,
};

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 16);
}

function toIsoString(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return trimmed;
  return date.toISOString();
}

export function CommunityEventsView({ api }: CommunityEventsViewProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("initiatives");
  const [initiatives, setInitiatives] = useState<AdminCommunityInitiative[]>([]);
  const [events, setEvents] = useState<AdminCuratedEvent[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [showInitiativeForm, setShowInitiativeForm] = useState(false);
  const [initiativeForm, setInitiativeForm] = useState<InitiativeFormState>(EMPTY_INITIATIVE_FORM);

  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState<EventFormState>(EMPTY_EVENT_FORM);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ciRes, evRes] = await Promise.all([
        api.listCommunityInitiatives(),
        api.listCuratedEvents(),
      ]);
      setInitiatives(ciRes.community_initiatives);
      setEvents(evRes.curated_events);
      setBranches(evRes.branches ?? []);
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text:
          err instanceof AdminApiError
            ? err.message
            : "Unable to load community initiatives and events.",
      });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function openCreateInitiative() {
    setInitiativeForm(EMPTY_INITIATIVE_FORM);
    setShowInitiativeForm(true);
    setStatusMessage(null);
  }

  function openEditInitiative(item: AdminCommunityInitiative) {
    setInitiativeForm({
      id: item.id,
      slug: item.slug,
      title: item.title,
      metric_highlight: item.metric_highlight ?? "",
      body: item.body,
      sort_order: String(item.sort_order),
      active: item.active,
    });
    setShowInitiativeForm(true);
    setStatusMessage(null);
  }

  async function handleSaveInitiative(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    const payload = {
      slug: initiativeForm.slug.trim(),
      title: initiativeForm.title.trim(),
      metric_highlight: initiativeForm.metric_highlight.trim() || null,
      body: initiativeForm.body.trim(),
      sort_order: Number.parseInt(initiativeForm.sort_order, 10) || 0,
      active: initiativeForm.active,
    };

    try {
      if (initiativeForm.id !== null) {
        const res = await api.updateCommunityInitiative(initiativeForm.id, payload);
        setInitiatives((prev) =>
          prev.map((item) =>
            item.id === res.community_initiative.id ? res.community_initiative : item,
          ),
        );
        setStatusMessage({ kind: "success", text: "Community initiative updated." });
      } else {
        const res = await api.createCommunityInitiative(payload);
        setInitiatives((prev) => [...prev, res.community_initiative]);
        setStatusMessage({ kind: "success", text: "Community initiative created." });
      }
      setShowInitiativeForm(false);
      setInitiativeForm(EMPTY_INITIATIVE_FORM);
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not save community initiative.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleInitiativeActive(item: AdminCommunityInitiative) {
    setStatusMessage(null);
    try {
      const res = await api.updateCommunityInitiative(item.id, { active: !item.active });
      setInitiatives((prev) =>
        prev.map((row) =>
          row.id === res.community_initiative.id ? res.community_initiative : row,
        ),
      );
      setStatusMessage({
        kind: "success",
        text: res.community_initiative.active
          ? `"${res.community_initiative.title}" is now active.`
          : `"${res.community_initiative.title}" is now hidden.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not update status.",
      });
    }
  }

  async function handleDeleteInitiative(item: AdminCommunityInitiative) {
    setStatusMessage(null);
    try {
      await api.deleteCommunityInitiative(item.id);
      setInitiatives((prev) => prev.filter((row) => row.id !== item.id));
      setStatusMessage({ kind: "success", text: `"${item.title}" deleted.` });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not delete initiative.",
      });
    }
  }

  function openCreateEvent() {
    setEventForm(EMPTY_EVENT_FORM);
    setShowEventForm(true);
    setStatusMessage(null);
  }

  function openEditEvent(item: AdminCuratedEvent) {
    setEventForm({
      id: item.id,
      slug: item.slug,
      title: item.title,
      site_scope: item.site_scope,
      timezone: item.timezone,
      starts_at: toDateTimeLocal(item.starts_at),
      ends_at: toDateTimeLocal(item.ends_at),
      venue: item.venue ?? "",
      summary: item.summary,
      rules_pdf_url: item.rules_pdf_url ?? "",
      partner_link_url: item.partner_link_url ?? "",
      source_kind: item.source_kind,
      age_gate_21: item.age_gate_21,
      branch_id: item.branch_id ? String(item.branch_id) : "",
      active: item.active,
    });
    setShowEventForm(true);
    setStatusMessage(null);
  }

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    const payload = {
      slug: eventForm.slug.trim(),
      title: eventForm.title.trim(),
      site_scope: eventForm.site_scope,
      timezone: eventForm.timezone.trim() || "Pacific/Guam",
      starts_at: toIsoString(eventForm.starts_at) ?? eventForm.starts_at,
      ends_at: toIsoString(eventForm.ends_at),
      venue: eventForm.venue.trim() || null,
      summary: eventForm.summary.trim(),
      rules_pdf_url: eventForm.rules_pdf_url.trim() || null,
      partner_link_url: eventForm.partner_link_url.trim() || null,
      source_kind: eventForm.source_kind,
      age_gate_21: eventForm.age_gate_21,
      branch_id: eventForm.branch_id ? Number.parseInt(eventForm.branch_id, 10) : null,
      active: eventForm.active,
    };

    try {
      if (eventForm.id !== null) {
        const res = await api.updateCuratedEvent(eventForm.id, payload);
        setEvents((prev) =>
          prev.map((row) => (row.id === res.curated_event.id ? res.curated_event : row)),
        );
        setStatusMessage({ kind: "success", text: "Curated event updated." });
      } else {
        const res = await api.createCuratedEvent(payload);
        setEvents((prev) => [...prev, res.curated_event]);
        setStatusMessage({ kind: "success", text: "Curated event created." });
      }
      setShowEventForm(false);
      setEventForm(EMPTY_EVENT_FORM);
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not save curated event.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleEventField(item: AdminCuratedEvent, field: "active" | "age_gate_21") {
    setStatusMessage(null);
    try {
      const res = await api.updateCuratedEvent(item.id, { [field]: !item[field] });
      setEvents((prev) =>
        prev.map((row) => (row.id === res.curated_event.id ? res.curated_event : row)),
      );
      setStatusMessage({
        kind: "success",
        text:
          field === "age_gate_21"
            ? `"${res.curated_event.title}" 21+ gate ${res.curated_event.age_gate_21 ? "enabled" : "disabled"}.`
            : `"${res.curated_event.title}" ${res.curated_event.active ? "activated" : "hidden"}.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not update event.",
      });
    }
  }

  async function handleDeleteEvent(item: AdminCuratedEvent) {
    setStatusMessage(null);
    try {
      await api.deleteCuratedEvent(item.id);
      setEvents((prev) => prev.filter((row) => row.id !== item.id));
      setStatusMessage({ kind: "success", text: `"${item.title}" deleted.` });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not delete event.",
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + Tabs (UI-01 single horizontal scroll row) */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">
            Community &amp; Events
          </h2>
          <p className="mt-1 text-sm text-neutral-600">
            Manage open corporate community initiatives and curated signature events.
          </p>
        </div>

        <button
          type="button"
          onClick={activeTab === "initiatives" ? openCreateInitiative : openCreateEvent}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 transition-transform duration-150 active:scale-[0.97]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{activeTab === "initiatives" ? "New Initiative" : "New Event"}</span>
        </button>
      </div>

      {/* Reserved Status Feedback Area (UI-07: never shifts layout on feedback) */}
      <div className="min-h-[44px]" aria-live="polite">
        {statusMessage ? (
          <div
            role={statusMessage.kind === "error" ? "alert" : "status"}
            className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-sm font-medium ${
              statusMessage.kind === "error"
                ? "border-red-200 bg-red-50 text-red-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            <span>{statusMessage.text}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              aria-label="Dismiss message"
              className="ml-3 rounded p-1 hover:bg-black/5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      <div
        role="tablist"
        aria-label="Community and Events sections"
        data-scroll-row
        className="flex flex-nowrap items-center gap-2 overflow-x-auto border-b pb-3"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "initiatives"}
          onClick={() => {
            setActiveTab("initiatives");
            setShowEventForm(false);
          }}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "initiatives"
              ? "bg-neutral-950 text-white"
              : "bg-white text-neutral-700 hover:bg-neutral-100"
          }`}
        >
          <HeartHandshake className="h-4 w-4" aria-hidden="true" />
          <span>Community Initiatives ({initiatives.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "events"}
          onClick={() => {
            setActiveTab("events");
            setShowInitiativeForm(false);
          }}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "events"
              ? "bg-neutral-950 text-white"
              : "bg-white text-neutral-700 hover:bg-neutral-100"
          }`}
        >
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
          <span>Curated Events ({events.length})</span>
        </button>
      </div>

      {/* Community Initiatives Tab */}
      {activeTab === "initiatives" ? (
        <div className="space-y-5">
          {showInitiativeForm ? (
            <form
              onSubmit={handleSaveInitiative}
              className="rounded-xl border bg-white p-6 space-y-4"
              style={{ borderColor: "var(--ambros-hairline)" }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-neutral-950">
                  {initiativeForm.id !== null
                    ? "Edit Community Initiative"
                    : "New Community Initiative"}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowInitiativeForm(false)}
                  aria-label="Close initiative form"
                  className="rounded-lg p-1.5 text-neutral-600 hover:bg-neutral-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Title
                  </span>
                  <input
                    type="text"
                    required
                    value={initiativeForm.title}
                    onChange={(e) =>
                      setInitiativeForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Slug
                  </span>
                  <input
                    type="text"
                    required
                    placeholder="irecycle-guam"
                    value={initiativeForm.slug}
                    onChange={(e) =>
                      setInitiativeForm((prev) => ({ ...prev, slug: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Metric Highlight
                  </span>
                  <input
                    type="text"
                    placeholder="11M+ Aluminum Cans Recycled"
                    value={initiativeForm.metric_highlight}
                    onChange={(e) =>
                      setInitiativeForm((prev) => ({ ...prev, metric_highlight: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Sort Order
                  </span>
                  <input
                    type="number"
                    value={initiativeForm.sort_order}
                    onChange={(e) =>
                      setInitiativeForm((prev) => ({ ...prev, sort_order: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                  Description
                </span>
                <textarea
                  required
                  rows={3}
                  value={initiativeForm.body}
                  onChange={(e) => setInitiativeForm((prev) => ({ ...prev, body: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
                <input
                  type="checkbox"
                  checked={initiativeForm.active}
                  onChange={(e) =>
                    setInitiativeForm((prev) => ({ ...prev, active: e.target.checked }))
                  }
                />
                <span>Visible on public site</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInitiativeForm(false)}
                  className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Initiative"}
                </button>
              </div>
            </form>
          ) : null}

          {loading ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              Loading community initiatives...
            </div>
          ) : initiatives.length === 0 ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              No community initiatives yet. Select &ldquo;New Initiative&rdquo; to create one.
            </div>
          ) : (
            <div className="space-y-3">
              {initiatives.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-white p-5"
                  style={{ borderColor: "var(--ambros-hairline)" }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-neutral-950">{item.title}</h3>
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-mono text-neutral-700">
                        {item.slug}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-semibold ${
                          item.active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-neutral-200 text-neutral-700"
                        }`}
                      >
                        {item.active ? "Active" : "Hidden"}
                      </span>
                    </div>
                    {item.metric_highlight ? (
                      <p
                        className="text-xs font-semibold uppercase tracking-wide"
                        style={{ color: "var(--ambros-crimson)" }}
                      >
                        {item.metric_highlight}
                      </p>
                    ) : null}
                    <p className="text-sm text-neutral-600">{item.body}</p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleInitiativeActive(item)}
                      className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      {item.active ? "Hide" : "Activate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditInitiative(item)}
                      aria-label={`Edit ${item.title}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteInitiative(item)}
                      aria-label={`Delete ${item.title}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Curated Events Tab */}
      {activeTab === "events" ? (
        <div className="space-y-5">
          {showEventForm ? (
            <form
              onSubmit={handleSaveEvent}
              className="rounded-xl border bg-white p-6 space-y-4"
              style={{ borderColor: "var(--ambros-hairline)" }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-neutral-950">
                  {eventForm.id !== null ? "Edit Curated Event" : "New Curated Event"}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowEventForm(false)}
                  aria-label="Close event form"
                  className="rounded-lg p-1.5 text-neutral-600 hover:bg-neutral-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Event Title
                  </span>
                  <input
                    type="text"
                    required
                    value={eventForm.title}
                    onChange={(e) => setEventForm((prev) => ({ ...prev, title: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Event Slug
                  </span>
                  <input
                    type="text"
                    required
                    placeholder="annual-fishing-derby"
                    value={eventForm.slug}
                    onChange={(e) => setEventForm((prev) => ({ ...prev, slug: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Site Scope
                  </span>
                  <select
                    value={eventForm.site_scope}
                    onChange={(e) =>
                      setEventForm((prev) => ({
                        ...prev,
                        site_scope: e.target.value as EventSiteScope,
                      }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  >
                    <option value="ambros">Ambros Corporate</option>
                    <option value="current">Current Guam</option>
                    <option value="both">Both Sites</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Source Kind
                  </span>
                  <select
                    value={eventForm.source_kind}
                    onChange={(e) =>
                      setEventForm((prev) => ({
                        ...prev,
                        source_kind: e.target.value as EventSourceKind,
                      }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  >
                    <option value="curated">Curated</option>
                    <option value="hafapass">HafaPass</option>
                    <option value="hafagolf">HafaGolf</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Starts At
                  </span>
                  <input
                    type="datetime-local"
                    required
                    value={eventForm.starts_at}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, starts_at: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Ends At (Optional)
                  </span>
                  <input
                    type="datetime-local"
                    value={eventForm.ends_at}
                    onChange={(e) => setEventForm((prev) => ({ ...prev, ends_at: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Venue
                  </span>
                  <input
                    type="text"
                    value={eventForm.venue}
                    onChange={(e) => setEventForm((prev) => ({ ...prev, venue: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Branch (Optional)
                  </span>
                  <select
                    value={eventForm.branch_id}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, branch_id: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  >
                    <option value="">All Branches</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Rules PDF URL (HTTPS)
                  </span>
                  <input
                    type="url"
                    placeholder="https://..."
                    value={eventForm.rules_pdf_url}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, rules_pdf_url: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                    Partner Link URL (HTTPS)
                  </span>
                  <input
                    type="url"
                    placeholder="https://..."
                    value={eventForm.partner_link_url}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, partner_link_url: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                  Summary
                </span>
                <textarea
                  required
                  rows={3}
                  value={eventForm.summary}
                  onChange={(e) => setEventForm((prev) => ({ ...prev, summary: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                />
              </label>

              <div className="flex flex-wrap gap-6">
                <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
                  <input
                    type="checkbox"
                    checked={eventForm.age_gate_21}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, age_gate_21: e.target.checked }))
                    }
                  />
                  <span>Require 21+ age gate</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
                  <input
                    type="checkbox"
                    checked={eventForm.active}
                    onChange={(e) =>
                      setEventForm((prev) => ({ ...prev, active: e.target.checked }))
                    }
                  />
                  <span>Visible on public site</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEventForm(false)}
                  className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Event"}
                </button>
              </div>
            </form>
          ) : null}

          {loading ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              Loading curated events...
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              No curated events yet. Select &ldquo;New Event&rdquo; to create one.
            </div>
          ) : (
            <div className="space-y-3">
              {events.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-white p-5"
                  style={{ borderColor: "var(--ambros-hairline)" }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-neutral-950">{item.title}</h3>
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-mono text-neutral-700">
                        {item.slug}
                      </span>
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium uppercase text-neutral-700">
                        {item.site_scope}
                      </span>
                      {item.age_gate_21 ? (
                        <span className="inline-flex items-center gap-1 rounded bg-neutral-950 px-2 py-0.5 text-xs font-semibold text-white">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>21+</span>
                        </span>
                      ) : null}
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-semibold ${
                          item.active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-neutral-200 text-neutral-700"
                        }`}
                      >
                        {item.active ? "Active" : "Hidden"}
                      </span>
                    </div>
                    <p className="text-sm text-neutral-600">{item.summary}</p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleEventField(item, "age_gate_21")}
                      className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      {item.age_gate_21 ? "Remove 21+ Gate" : "Enable 21+ Gate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleEventField(item, "active")}
                      className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      {item.active ? "Hide" : "Activate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditEvent(item)}
                      aria-label={`Edit ${item.title}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteEvent(item)}
                      aria-label={`Delete ${item.title}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
