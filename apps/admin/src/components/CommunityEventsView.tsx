import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, HeartHandshake, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  applyOrder,
  Badge,
  Button,
  ConfirmDialog,
  ListThumb,
  ReorderableList,
  TabRow,
  useUnsavedChangesWarning,
  useReplyOrder,
} from "../ui";
import {
  EVENT_TABS,
  eventTab,
  eventWhen,
  openTab,
  readListParam,
  sortEventsForTab,
  SITE_LABEL,
  tabsWithCounts,
  thumbSrc,
  writeListParam,
  type EventListTab,
} from "../lib/contentLists";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "../lib/eventDateTime";
import { canAny } from "../lib/permissions";
import type {
  AdminCommunityInitiative,
  AdminCuratedEvent,
  AdminMeResponse,
  BranchRef,
  EventSiteScope,
  EventSourceKind,
} from "../types/admin";
import { OpenOnSite } from "./OpenOnSite";
import { recordPages } from "../lib/siteLinks";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker, PhotoWaitingBadge } from "./PhotoPicker";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

interface CommunityEventsViewProps {
  api: AdminApiClient;
  /**
   * `/admin/me` permissions decide which halves show: community initiatives need
   * `ambros.community`; events need `ambros.events` or `current.events`, and the site-scope
   * picker offers only sites the person manages (both needs both).
   */
  me?: Pick<AdminMeResponse, "permissions">;
}

const SCOPE_OPTIONS: { value: EventSiteScope; label: string }[] = [
  { value: "ambros", label: "Ambros Corporate" },
  { value: "current", label: "Current Guam" },
  { value: "both", label: "Both Sites" },
];

function eventAccess(me?: Pick<AdminMeResponse, "permissions">) {
  if (!me?.permissions) {
    return {
      initiatives: true,
      manageInitiatives: true,
      events: true,
      scopes: SCOPE_OPTIONS.map((o) => o.value),
    };
  }
  const manageAmbros = canAny(me, "ambros.events", "manage");
  const manageCurrent = canAny(me, "current.events", "manage");
  const scopes: EventSiteScope[] = [];
  if (manageAmbros) scopes.push("ambros");
  if (manageCurrent) scopes.push("current");
  if (manageAmbros && manageCurrent) scopes.push("both");
  return {
    initiatives: canAny(me, "ambros.community", "view"),
    manageInitiatives: canAny(me, "ambros.community", "manage"),
    events: canAny(me, "ambros.events", "view") || canAny(me, "current.events", "view"),
    scopes,
  };
}

type ActiveTab = "initiatives" | "events";

const EVENT_TAB_EMPTY: Record<EventListTab, string> = {
  upcoming: "No upcoming events. Select “New Event” to add one.",
  past: "No past events yet.",
  hidden: "No hidden events.",
};

const EVENT_TIMEZONES = [
  "Pacific/Guam",
  "Pacific/Saipan",
  "Pacific/Palau",
  "Pacific/Pago_Pago",
] as const;

interface InitiativeFormState {
  id: number | null;
  slug: string;
  title: string;
  metric_highlight: string;
  body: string;
  media_id: number | null;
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
  no_alcohol_served: boolean | null;
  giveaway: boolean;
  branch_id: string;
  media_id: number | null;
  active: boolean;
}

const EMPTY_INITIATIVE_FORM: InitiativeFormState = {
  id: null,
  slug: "",
  title: "",
  metric_highlight: "",
  body: "",
  media_id: null,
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
  no_alcohol_served: null,
  giveaway: false,
  branch_id: "",
  media_id: null,
  active: true,
};

function readTabFromUrl(): ActiveTab {
  if (typeof window === "undefined") return "initiatives";
  const tab = new URLSearchParams(window.location.search).get("tab");
  return tab === "events" ? "events" : "initiatives";
}

/** What staff asked for while the event editor held unsaved changes. */
type LeaveIntent =
  | { kind: "event_tab"; tab: EventListTab }
  | { kind: "tab"; tab: ActiveTab }
  | { kind: "create_event" }
  | { kind: "edit_event"; eventId: number };

/** A tab this person can't see opens the other half instead. */
function clampTab(tab: ActiveTab, canSeeInitiatives: boolean, canSeeEvents: boolean): ActiveTab {
  if (tab === "initiatives" && !canSeeInitiatives) return "events";
  if (tab === "events" && !canSeeEvents) return "initiatives";
  return tab;
}

function writeTabToUrl(tab: ActiveTab): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export function CommunityEventsView({ api, me }: CommunityEventsViewProps) {
  const access = eventAccess(me);
  const emptyEventForm: EventFormState = {
    ...EMPTY_EVENT_FORM,
    site_scope: access.scopes[0] ?? EMPTY_EVENT_FORM.site_scope,
  };
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    clampTab(readTabFromUrl(), access.initiatives, access.events),
  );
  const [initiatives, setInitiatives] = useState<AdminCommunityInitiative[]>([]);
  const [events, setEvents] = useState<AdminCuratedEvent[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // True while the event photo is checked against a changed 21+ setting: Save waits for it.
  // The event's photo: Save waits while it's checked against a changed 21+ setting, or while a
  // new one uploads (slice M-Q1).
  const eventPhotoHold = usePhotoSaveHold();
  const eventPhotoChecking = eventPhotoHold.holding;
  // The initiative's photo: Save waits while a new one uploads or is checked (slice M-Q1).
  const initiativePhotoHold = usePhotoSaveHold();

  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [creatingInitiative, setCreatingInitiative] = useState(false);
  const [editingInitiativeId, setEditingInitiativeId] = useState<number | null>(null);
  const [initiativeForm, setInitiativeForm] = useState<InitiativeFormState>(EMPTY_INITIATIVE_FORM);
  // Counts new drafts, so each one is a different record to its photo field.
  const [draftCount, setDraftCount] = useState(0);
  const [confirmDeleteInitiativeId, setConfirmDeleteInitiativeId] = useState<number | null>(null);

  const [creatingEvent, setCreatingEvent] = useState(false);
  const [editingEventId, setEditingEventId] = useState<number | null>(null);
  const [eventForm, setEventForm] = useState<EventFormState>(emptyEventForm);
  // The saved values the open editor started from: unsaved changes are the difference.
  const [eventBaseline, setEventBaseline] = useState<EventFormState | null>(null);
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<number | null>(null);
  // What staff asked to do while the event editor held unsaved changes, done once they confirm.
  // An intent, not a closure: it is worked out against the list as it is when they confirm.
  const [pendingLeave, setPendingLeave] = useState<LeaveIntent | null>(null);

  const eventDirty =
    editingEventId !== null &&
    eventBaseline !== null &&
    JSON.stringify(eventForm) !== JSON.stringify(eventBaseline);
  useUnsavedChangesWarning(eventDirty);

  // Live values for handlers that finish later (a PATCH or DELETE reply, a Back): never a stale
  // render's. The editing id is only ever set through setEditingEvent, which keeps both in step.
  const editingEventIdRef = useRef<number | null>(null);
  const eventDirtyRef = useRef(eventDirty);
  useEffect(() => {
    eventDirtyRef.current = eventDirty;
  }, [eventDirty]);

  /** Opens (an id) or closes (null) the event editor; closing drops its saved starting values. */
  function setEditingEvent(id: number | null) {
    editingEventIdRef.current = id;
    setEditingEventId(id);
    if (id === null) setEventBaseline(null);
  }

  /**
   * The one way to close or replace the open event editor (another event tab, the Initiatives
   * tab, New Event, Edit on a row). With unsaved changes it asks first; Leave closes the editor
   * and then does what was asked, Keep editing does nothing.
   */
  function requestLeaveEditor(intent: LeaveIntent) {
    if (eventDirty) {
      setPendingLeave(intent);
      return;
    }
    runLeaveIntent(intent);
  }

  function confirmLeaveEditor() {
    const intent = pendingLeave;
    setPendingLeave(null);
    setEditingEvent(null);
    if (intent) runLeaveIntent(intent);
  }

  function runLeaveIntent(intent: LeaveIntent) {
    switch (intent.kind) {
      case "event_tab":
        switchEventTab(intent.tab);
        return;
      case "tab":
        showTab(intent.tab);
        return;
      case "create_event":
        openCreateEvent();
        return;
      case "edit_event": {
        // The event as the list holds it now (a Hide or 21+ change may have landed meanwhile).
        const fresh = events.find((event) => event.id === intent.eventId);
        if (!fresh) return;
        showEventTab(eventTab(fresh, now));
        openEditEvent(fresh);
      }
    }
  }

  // Upcoming, Past and Hidden (slice W1). Until someone picks a tab, the first one with events
  // opens. A tab shows exactly the events its count says.
  const [chosenEventTab, setChosenEventTab] = useState<EventListTab | null>(() =>
    readListParam("event_list", ["upcoming", "past", "hidden"] as const),
  );
  // "Now" for sorting events into tabs. It moves only when the list loads or an event is saved,
  // so typing in the editor never shifts a row to another tab.
  const [now, setNow] = useState(() => Date.now());
  const eventTabs = tabsWithCounts(events, (event) => eventTab(event, now), EVENT_TABS);
  const shownEventTab = openTab(eventTabs, chosenEventTab);
  // Sorted here by start time, not left in the API's order (a local create or a new date would
  // land out of place): Past reads newest first; Upcoming and Hidden read soonest first.
  const shownEvents = sortEventsForTab(
    events.filter((event) => eventTab(event, now) === shownEventTab),
    shownEventTab,
  );
  // Each row's date and time line, worked out once per render.
  const whenLine = new Map(
    shownEvents.map((event) => {
      const when = eventWhen(event);
      return [event.id, when.time ? `${when.date} · ${when.time}` : when.date];
    }),
  );

  function showEventTab(next: EventListTab) {
    setChosenEventTab(next);
    writeListParam("event_list", next);
  }

  function switchEventTab(next: EventListTab) {
    showEventTab(next);
    setConfirmDeleteEventId(null);
    // Picking another tab closes an open editor, so no row shows outside its own tab.
    setEditingEvent(null);
  }

  function selectEventTab(next: EventListTab) {
    if (next === shownEventTab) return;
    requestLeaveEditor({ kind: "event_tab", tab: next });
  }

  // After a list_changed answer: reload only the initiatives, without the loading state, so the
  // conflict message and the rest of the screen stay up. A
  // failed reload is reported by the list.
  // Late replies never overwrite newer changes (one rule for every list screen). The tickets
  // live here, so they survive the initiatives list remounting on a tab switch.
  const replies = useReplyOrder();

  const refreshInitiatives = useCallback(
    () =>
      replies.refreshLatest(
        "list",
        () => api.listCommunityInitiatives(),
        (res) => setInitiatives(res.community_initiatives),
      ),
    [api, replies],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    const result = await replies.loadLatest("*", () =>
      Promise.all([
        access.initiatives ? api.listCommunityInitiatives() : Promise.resolve(null),
        access.events ? api.listCuratedEvents() : Promise.resolve(null),
      ]),
    );
    // A newer load owns the lists (and the loading state).
    if (result === null) return;
    if (result.ok) {
      const [ciRes, evRes] = result.value;
      setInitiatives(ciRes?.community_initiatives ?? []);
      setEvents(evRes?.curated_events ?? []);
      setNow(Date.now());
      setBranches(evRes?.branches ?? []);
    } else {
      setStatusMessage({
        kind: "error",
        text:
          result.error instanceof AdminApiError
            ? result.error.message
            : "Unable to load community initiatives and events.",
      });
    }
    setLoading(false);
  }, [api, access.initiatives, access.events, replies]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const canSeeInitiatives = access.initiatives;
  const canSeeEvents = access.events;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      // A Back/Forward answers any question this screen was asking: never two dialogs at once.
      setPendingLeave(null);
      // Back/Forward to another screen: the shell handles leaving (and asks if needed).
      if (new URLSearchParams(window.location.search).get("section") !== "events") return;
      const next = clampTab(readTabFromUrl(), canSeeInitiatives, canSeeEvents);
      // Unsaved changes in the event editor: a tab in the address that would hide it doesn't,
      // and the address goes back to the tab on view.
      if (next !== "events" && eventDirtyRef.current) {
        writeTabToUrl("events");
        return;
      }
      setActiveTab(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [canSeeInitiatives, canSeeEvents]);

  function selectTab(next: ActiveTab) {
    if (next === activeTab) return;
    requestLeaveEditor({ kind: "tab", tab: next });
  }

  function showTab(next: ActiveTab) {
    setActiveTab(next);
    writeTabToUrl(next);
    if (next === "initiatives") {
      setCreatingEvent(false);
      setEditingEvent(null);
      setConfirmDeleteEventId(null);
    } else {
      setCreatingInitiative(false);
      setEditingInitiativeId(null);
      setConfirmDeleteInitiativeId(null);
    }
  }

  function closeInitiativeForm() {
    setCreatingInitiative(false);
    setEditingInitiativeId(null);
    setInitiativeForm(EMPTY_INITIATIVE_FORM);
  }

  function openCreateInitiative() {
    // A new draft is a new record for its photo field: a photo still uploading for the last
    // draft never fills this one.
    setDraftCount((n) => n + 1);
    setEditingInitiativeId(null);
    setConfirmDeleteInitiativeId(null);
    setInitiativeForm(EMPTY_INITIATIVE_FORM);
    setCreatingInitiative(true);
    setStatusMessage(null);
  }

  function openEditInitiative(item: AdminCommunityInitiative) {
    setCreatingInitiative(false);
    setConfirmDeleteInitiativeId(null);
    setInitiativeForm({
      id: item.id,
      slug: item.slug,
      title: item.title,
      metric_highlight: item.metric_highlight ?? "",
      body: item.body,
      media_id: item.media_id ?? null,
      active: item.active,
    });
    setEditingInitiativeId(item.id);
    setStatusMessage(null);
  }

  async function handleSaveInitiative(event: FormEvent) {
    event.preventDefault();
    // A new photo still uploading (or being checked): Save waits for it.
    if (initiativePhotoHold.holding) return;
    setSaving(true);
    setStatusMessage(null);

    const payload = {
      slug: initiativeForm.slug.trim(),
      title: initiativeForm.title.trim(),
      metric_highlight: initiativeForm.metric_highlight.trim() || null,
      body: initiativeForm.body.trim(),
      media_id: initiativeForm.media_id,
      active: initiativeForm.active,
    };

    // Only a request that is really sent takes a ticket (validation above may stop here).
    replies.begin("write");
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
      closeInitiativeForm();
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
    replies.begin("write");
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
    replies.begin("write");
    setStatusMessage(null);
    try {
      await api.deleteCommunityInitiative(item.id);
      setInitiatives((prev) => prev.filter((row) => row.id !== item.id));
      setConfirmDeleteInitiativeId(null);
      if (editingInitiativeId === item.id) {
        closeInitiativeForm();
      }
      setStatusMessage({ kind: "success", text: `"${item.title}" deleted.` });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not delete initiative.",
      });
    }
  }

  function closeEventForm() {
    setCreatingEvent(false);
    setEditingEvent(null);
    setEventForm(emptyEventForm);
  }

  function openCreateEvent() {
    setDraftCount((n) => n + 1);
    setEditingEvent(null);
    setConfirmDeleteEventId(null);
    setEventForm(emptyEventForm);
    setCreatingEvent(true);
    setStatusMessage(null);
  }

  function openEditEvent(item: AdminCuratedEvent) {
    setCreatingEvent(false);
    setConfirmDeleteEventId(null);
    const tz = item.timezone || "Pacific/Guam";
    const opened: EventFormState = {
      id: item.id,
      slug: item.slug,
      title: item.title,
      site_scope: item.site_scope,
      timezone: tz,
      starts_at: formatIsoForTimeZoneInput(item.starts_at, tz),
      ends_at: formatIsoForTimeZoneInput(item.ends_at, tz),
      venue: item.venue ?? "",
      summary: item.summary,
      rules_pdf_url: item.rules_pdf_url ?? "",
      partner_link_url: item.partner_link_url ?? "",
      source_kind: item.source_kind,
      age_gate_21: item.age_gate_21,
      no_alcohol_served: item.no_alcohol_served === true ? true : null,
      giveaway: item.giveaway ?? false,
      branch_id: item.branch_id ? String(item.branch_id) : "",
      media_id: item.media_id ?? null,
      active: item.active,
    };
    setEventForm(opened);
    setEventBaseline(opened);
    setEditingEvent(item.id);
    setStatusMessage(null);
  }

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    if (eventPhotoChecking) return;
    setSaving(true);
    setStatusMessage(null);

    const tz = eventForm.timezone.trim() || "Pacific/Guam";
    const payload = {
      slug: eventForm.slug.trim(),
      title: eventForm.title.trim(),
      site_scope: eventForm.site_scope,
      timezone: tz,
      starts_at: parseTimeZoneInputToIso(eventForm.starts_at, tz) ?? eventForm.starts_at,
      ends_at: parseTimeZoneInputToIso(eventForm.ends_at, tz),
      venue: eventForm.venue.trim() || null,
      summary: eventForm.summary.trim(),
      rules_pdf_url: eventForm.rules_pdf_url.trim() || null,
      partner_link_url: eventForm.partner_link_url.trim() || null,
      source_kind: eventForm.source_kind,
      age_gate_21: eventForm.age_gate_21,
      no_alcohol_served: eventForm.no_alcohol_served,
      giveaway: eventForm.giveaway,
      branch_id: eventForm.branch_id ? Number.parseInt(eventForm.branch_id, 10) : null,
      media_id: eventForm.media_id,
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
      setNow(Date.now());
      closeEventForm();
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
      const saved = res.curated_event;
      const savedAt = Date.now();
      setEvents((prev) => prev.map((row) => (row.id === saved.id ? saved : row)));
      // The editor open now (the ref), not when the button was pressed: staff may have opened
      // another event while the request was out.
      const openId = editingEventIdRef.current;
      // A new "now" re-sorts the tabs; only when no other event's editor could move with it.
      if (openId === null || openId === saved.id) setNow(savedAt);
      if (openId === saved.id) {
        // The event being edited: in the same update, follow it to its new tab (so its editor
        // stays mounted, with focus and the photo picker) and take the new value into the form
        // and its baseline, so Save doesn't undo the toggle and it isn't an unsaved change.
        showEventTab(eventTab(saved, savedAt));
        setEventForm((prev) => (prev.id === saved.id ? { ...prev, [field]: saved[field] } : prev));
        setEventBaseline((prev) =>
          prev && prev.id === saved.id ? { ...prev, [field]: saved[field] } : prev,
        );
      }
      setStatusMessage({
        kind: "success",
        text:
          field === "age_gate_21"
            ? `"${res.curated_event.title}" marked ${res.curated_event.age_gate_21 ? "adults 21 and over" : "all ages"}.`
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
      setConfirmDeleteEventId(null);
      if (editingEventIdRef.current === item.id) {
        closeEventForm();
      }
      setStatusMessage({ kind: "success", text: `"${item.title}" deleted.` });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not delete event.",
      });
    }
  }

  function renderInitiativeForm(isInlineEdit: boolean) {
    return (
      <form
        onSubmit={handleSaveInitiative}
        data-testid={
          isInlineEdit ? `initiative-edit-form-${initiativeForm.id}` : "initiative-create-form"
        }
        className={`rounded-xl border bg-white p-6 space-y-4 ${
          isInlineEdit ? "border-neutral-900/30 shadow-xs" : ""
        }`}
        style={isInlineEdit ? undefined : { borderColor: "var(--ambros-hairline)" }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-neutral-950">
            {isInlineEdit ? "Edit Community Initiative" : "New Community Initiative"}
          </h2>
          <button
            type="button"
            onClick={closeInitiativeForm}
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
              onChange={(e) => setInitiativeForm((prev) => ({ ...prev, title: e.target.value }))}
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
              placeholder="community-program-slug"
              value={initiativeForm.slug}
              onChange={(e) => setInitiativeForm((prev) => ({ ...prev, slug: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
              Metric Highlight
            </span>
            <input
              type="text"
              placeholder="100+ Sample Units"
              value={initiativeForm.metric_highlight}
              onChange={(e) =>
                setInitiativeForm((prev) => ({ ...prev, metric_highlight: e.target.value }))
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

        <PhotoPicker
          api={api}
          slot="community"
          label="Photo"
          help="Optional. No alcohol or tobacco, nobody under 21."
          value={initiativeForm.media_id}
          recordKey={initiativeForm.id ?? `new-${draftCount}`}
          onCheckingChange={initiativePhotoHold.track("photo")}
          onChange={(id) => setInitiativeForm((prev) => ({ ...prev, media_id: id }))}
          testId="initiative-photo"
          altHint={nameHint(initiativeForm.title)}
        />

        <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
          <input
            type="checkbox"
            checked={initiativeForm.active}
            onChange={(e) => setInitiativeForm((prev) => ({ ...prev, active: e.target.checked }))}
          />
          <span>Visible on public site</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={closeInitiativeForm}
            className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Cancel
          </button>
          <PhotoSaveHoldNote reason={initiativePhotoHold.reason} />
          <button
            type="submit"
            disabled={saving || initiativePhotoHold.holding}
            className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Initiative"}
          </button>
        </div>
      </form>
    );
  }

  function renderEventForm(isInlineEdit: boolean) {
    const timezoneOptions: string[] = [...EVENT_TIMEZONES];
    if (eventForm.timezone && !timezoneOptions.includes(eventForm.timezone)) {
      timezoneOptions.push(eventForm.timezone);
    }

    return (
      <form
        onSubmit={handleSaveEvent}
        data-testid={isInlineEdit ? `event-edit-form-${eventForm.id}` : "event-create-form"}
        className={`rounded-xl border bg-white p-6 space-y-4 ${
          isInlineEdit ? "border-neutral-900/30 shadow-xs" : ""
        }`}
        style={isInlineEdit ? undefined : { borderColor: "var(--ambros-hairline)" }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-neutral-950">
            {isInlineEdit ? "Edit Curated Event" : "New Curated Event"}
          </h2>
          <button
            type="button"
            onClick={closeEventForm}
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
              placeholder="signature-event-slug"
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
              {SCOPE_OPTIONS.filter(
                (option) =>
                  access.scopes.includes(option.value) || option.value === eventForm.site_scope,
              ).map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                  disabled={!access.scopes.includes(option.value)}
                >
                  {option.label}
                </option>
              ))}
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
              Timezone
            </span>
            <select
              value={eventForm.timezone}
              onChange={(e) => setEventForm((prev) => ({ ...prev, timezone: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
              Branch (Optional)
            </span>
            <select
              value={eventForm.branch_id}
              onChange={(e) => setEventForm((prev) => ({ ...prev, branch_id: e.target.value }))}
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
              Starts At ({eventForm.timezone})
            </span>
            <input
              type="datetime-local"
              required
              value={eventForm.starts_at}
              onChange={(e) => setEventForm((prev) => ({ ...prev, starts_at: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
              Ends At (Optional, {eventForm.timezone})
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
              Rules PDF URL (HTTPS)
            </span>
            <input
              type="url"
              placeholder="https://..."
              value={eventForm.rules_pdf_url}
              onChange={(e) => setEventForm((prev) => ({ ...prev, rules_pdf_url: e.target.value }))}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="block space-y-1 sm:col-span-2">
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

        <PhotoPicker
          api={api}
          // A 21+ event may show alcohol brand photos; an all-ages one may not. Switching the
          // setting takes off a photo the new setting can't use, and says why.
          slot={eventForm.age_gate_21 ? "event_21" : "event"}
          label="Photo"
          help={
            eventForm.age_gate_21
              ? "Optional. Nobody under 21. Alcohol only in alcohol brand or Current Guam photos."
              : "Optional. All-ages events: no alcohol or tobacco, nobody under 21."
          }
          value={eventForm.media_id}
          recordKey={eventForm.id ?? `new-${draftCount}`}
          onCheckingChange={eventPhotoHold.track("photo")}
          onChange={(id) => setEventForm((prev) => ({ ...prev, media_id: id }))}
          testId="event-photo"
          altHint={nameHint(eventForm.title)}
        />

        <div className="flex flex-wrap gap-6">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              checked={eventForm.age_gate_21}
              onChange={(e) => setEventForm((prev) => ({ ...prev, age_gate_21: e.target.checked }))}
            />
            <span>Adults 21 and over only (who may attend; the Ambros site has no age gate)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              checked={eventForm.no_alcohol_served === true}
              onChange={(e) => {
                const checked = e.target.checked;
                setEventForm((prev) => ({ ...prev, no_alcohol_served: checked ? true : null }));
              }}
            />
            <span>No alcohol served (show on Current Guam)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              checked={eventForm.giveaway}
              onChange={(e) => setEventForm((prev) => ({ ...prev, giveaway: e.target.checked }))}
            />
            <span>Has a giveaway (listed under Giveaways on Current Guam)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm font-medium text-neutral-800">
            <input
              type="checkbox"
              checked={eventForm.active}
              onChange={(e) => setEventForm((prev) => ({ ...prev, active: e.target.checked }))}
            />
            <span>Visible on public site</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={closeEventForm}
            className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Cancel
          </button>
          <PhotoSaveHoldNote reason={eventPhotoHold.reason} />
          <button
            type="submit"
            disabled={saving || eventPhotoChecking}
            className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Event"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <ScreenHeader section="events" />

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

      {/* Sub-tabs (UI-01 single horizontal scroll row; UX-05 persisted in ?tab=...) */}
      <div
        role="tablist"
        aria-label="Community and Events sections"
        data-scroll-row
        className="flex flex-nowrap items-center gap-2 overflow-x-auto border-b pb-3"
        style={{ borderColor: "var(--ambros-hairline)" }}
      >
        {access.initiatives && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "initiatives"}
            onClick={() => selectTab("initiatives")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "initiatives"
                ? "bg-neutral-950 text-white"
                : "bg-white text-neutral-700 hover:bg-neutral-100"
            }`}
          >
            <HeartHandshake className="h-4 w-4" aria-hidden="true" />
            <span>Community Initiatives ({initiatives.length})</span>
          </button>
        )}

        {access.events && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "events"}
            onClick={() => selectTab("events")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "events"
                ? "bg-neutral-950 text-white"
                : "bg-white text-neutral-700 hover:bg-neutral-100"
            }`}
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            <span>Curated Events ({events.length})</span>
          </button>
        )}
      </div>

      {/* Community Initiatives Tab */}
      {activeTab === "initiatives" ? (
        <div className="space-y-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-neutral-600">
                Open corporate initiatives displayed on the homepage and Community page.
              </p>
              {access.manageInitiatives && (
                <button
                  type="button"
                  onClick={openCreateInitiative}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 transition-transform duration-150 active:scale-[0.97]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New Initiative</span>
                </button>
              )}
            </div>

            {/* UI-07: Create form opens directly below the Add button */}
            {creatingInitiative ? renderInitiativeForm(false) : null}
          </div>

          {loading ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              Loading community initiatives...
            </div>
          ) : (
            <div className="space-y-2" data-testid="initiatives-list">
              {access.manageInitiatives && initiatives.length > 1 ? (
                <p className="text-sm text-neutral-600">
                  The site shows initiatives in this order. Use the arrows to move one; each change
                  saves right away.
                </p>
              ) : null}
              <ReorderableList
                items={initiatives}
                getId={(item) => item.id}
                getLabel={(item) => item.title}
                label="Community initiatives order"
                canReorder={access.manageInitiatives}
                onReorder={async (ids, previousIds) => {
                  setConfirmDeleteInitiativeId(null);
                  const ticket = replies.begin("order");
                  const res = await api.reorderCommunityInitiatives(ids, previousIds);
                  if (!replies.isCurrent(ticket)) return;
                  const saved = res.community_initiatives.map((item) => item.id);
                  // Apply the order to the list as it is now (an initiative created or deleted
                  // while the request was out keeps that change).
                  setInitiatives((prev) => applyOrder(prev, saved, (item) => item.id));
                }}
                onListChanged={refreshInitiatives}
                emptyState={
                  <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
                    No community initiatives yet. Select &ldquo;New Initiative&rdquo; to create one.
                  </div>
                }
                itemTestId={(item) => `initiative-row-${item.id}`}
                renderBelow={(item) =>
                  editingInitiativeId === item.id ? (
                    // UI-07: the edit form opens inline directly below the row being edited.
                    <div className="px-4 pb-4">{renderInitiativeForm(true)}</div>
                  ) : null
                }
                renderItem={(item) => (
                  <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3 xl:min-w-[320px]">
                      <ListThumb
                        src={thumbSrc(item.media)}
                        data-testid={`initiative-thumb-${item.id}`}
                      />
                      <div className="min-w-0 flex-1 space-y-1" data-list-content>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-bold text-neutral-950 [overflow-wrap:anywhere]">
                            {item.title}
                          </h2>
                          <Badge tone={item.active ? "success" : "neutral"}>
                            {item.active ? "Showing" : "Hidden"}
                          </Badge>
                          {item.media?.waiting_for_approval && <PhotoWaitingBadge />}
                        </div>
                        {item.metric_highlight ? (
                          <p
                            className="text-xs font-semibold uppercase tracking-wide"
                            style={{ color: "var(--ambros-crimson)" }}
                          >
                            {item.metric_highlight}
                          </p>
                        ) : null}
                        <p className="line-clamp-2 text-sm text-neutral-600">{item.body}</p>
                      </div>
                    </div>

                    {/* min-w-0, not shrink-0: at phone width the buttons wrap instead of being cut off. */}
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <OpenOnSite page={recordPages.communityProgram(item)} name={item.title} />
                      {confirmDeleteInitiativeId === item.id ? (
                        <div
                          role="group"
                          aria-label={`Confirm deletion of ${item.title}`}
                          className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm"
                        >
                          <span className="font-semibold text-red-900">Delete this item?</span>
                          <Button
                            variant="danger"
                            onClick={() => void handleDeleteInitiative(item)}
                          >
                            Confirm delete
                          </Button>
                          <Button onClick={() => setConfirmDeleteInitiativeId(null)}>Cancel</Button>
                        </div>
                      ) : access.manageInitiatives ? (
                        <>
                          <Button onClick={() => void handleToggleInitiativeActive(item)}>
                            {item.active ? "Hide" : "Activate"}
                          </Button>
                          <Button
                            onClick={() => openEditInitiative(item)}
                            aria-label={`Edit ${item.title}`}
                            icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                          >
                            Edit
                          </Button>
                          <Button
                            onClick={() => setConfirmDeleteInitiativeId(item.id)}
                            aria-label={`Delete ${item.title}`}
                            className="text-red-800"
                            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                          >
                            Delete
                          </Button>
                        </>
                      ) : (
                        <span
                          data-testid={`initiative-view-only-${item.id}`}
                          className="text-xs font-medium text-neutral-500"
                        >
                          View only
                        </span>
                      )}
                    </div>
                  </div>
                )}
              />
            </div>
          )}
        </div>
      ) : null}

      {/* Curated Events Tab */}
      {activeTab === "events" ? (
        <div className="space-y-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-neutral-600">
                Signature and 21+ curated events scheduled in their local island timezone.
              </p>
              {access.scopes.length > 0 && (
                <button
                  type="button"
                  onClick={() => requestLeaveEditor({ kind: "create_event" })}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 transition-transform duration-150 active:scale-[0.97]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New Event</span>
                </button>
              )}
            </div>

            {/* UI-07: Create form opens directly below the Add button */}
            {creatingEvent ? renderEventForm(false) : null}
          </div>

          {loading ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              Loading curated events...
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600">
              No curated events yet. Select &ldquo;New Event&rdquo; to create one.
            </div>
          ) : (
            <div className="space-y-3" data-testid="events-list">
              <TabRow
                label="Which events"
                items={eventTabs.map((tab) => ({
                  value: tab.value,
                  label: tab.label,
                  meta: `(${tab.count})`,
                }))}
                value={shownEventTab}
                onSelect={selectEventTab}
                panelClassName="space-y-3"
              >
                {shownEvents.length === 0 ? (
                  <div
                    className="rounded-xl border bg-white p-8 text-center text-sm text-neutral-600"
                    data-testid="events-tab-empty"
                  >
                    {EVENT_TAB_EMPTY[shownEventTab]}
                  </div>
                ) : null}
                {shownEvents.map((item) => (
                  <div key={item.id} data-testid={`event-row-${item.id}`} className="space-y-3">
                    <div
                      className="flex flex-col gap-3 rounded-xl xl:flex-row xl:items-start xl:justify-between border bg-white p-4 sm:p-5"
                      style={{ borderColor: "var(--ambros-hairline)" }}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3 xl:min-w-[320px]">
                        <ListThumb
                          src={thumbSrc(item.media)}
                          data-testid={`event-thumb-${item.id}`}
                        />
                        <div className="min-w-0 flex-1 space-y-1" data-list-content>
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-base font-bold text-neutral-950 [overflow-wrap:anywhere]">
                              {item.title}
                            </h2>
                            {item.age_gate_21 ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-neutral-950 px-2 py-0.5 text-xs font-semibold text-white">
                                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                <span>21+</span>
                              </span>
                            ) : null}
                            {item.active ? null : <Badge>Hidden</Badge>}
                            {item.media?.waiting_for_approval && <PhotoWaitingBadge />}
                            {item.active && eventTab(item, now) === "past" ? (
                              <Badge>Past</Badge>
                            ) : null}
                          </div>
                          <p
                            className="text-sm font-semibold text-neutral-900 tabular-nums"
                            data-testid={`event-when-${item.id}`}
                          >
                            {whenLine.get(item.id)}
                          </p>
                          <p className="text-sm text-neutral-600 [overflow-wrap:anywhere]">
                            {[
                              item.branch_name ?? "All islands",
                              item.venue,
                              `Shows on the ${SITE_LABEL[item.site_scope] ?? "website"}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      </div>

                      {/* min-w-0, not shrink-0: at phone width the buttons wrap instead of overflowing. */}
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <OpenOnSite page={recordPages.event(item)} name={item.title} />
                        {confirmDeleteEventId === item.id ? (
                          <div
                            role="group"
                            aria-label={`Confirm deletion of ${item.title}`}
                            className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm"
                          >
                            <span className="font-semibold text-red-900">Delete this item?</span>
                            <Button variant="danger" onClick={() => void handleDeleteEvent(item)}>
                              Confirm delete
                            </Button>
                            <Button onClick={() => setConfirmDeleteEventId(null)}>Cancel</Button>
                          </div>
                        ) : access.scopes.includes(item.site_scope) ? (
                          <>
                            <Button
                              onClick={() => void handleToggleEventField(item, "age_gate_21")}
                            >
                              {item.age_gate_21 ? "Mark all ages" : "Mark adults 21+"}
                            </Button>
                            <Button onClick={() => void handleToggleEventField(item, "active")}>
                              {item.active ? "Hide" : "Activate"}
                            </Button>
                            <Button
                              onClick={() =>
                                requestLeaveEditor({ kind: "edit_event", eventId: item.id })
                              }
                              aria-label={`Edit ${item.title}`}
                              icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                            >
                              Edit
                            </Button>
                            <Button
                              onClick={() => setConfirmDeleteEventId(item.id)}
                              aria-label={`Delete ${item.title}`}
                              className="text-red-800"
                              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                            >
                              Delete
                            </Button>
                          </>
                        ) : (
                          <span
                            data-testid={`event-view-only-${item.id}`}
                            className="text-xs font-medium text-neutral-500"
                          >
                            View only
                          </span>
                        )}
                      </div>
                    </div>

                    {/* UI-07: Edit form opens inline directly below the row being edited */}
                    {editingEventId === item.id ? renderEventForm(true) : null}
                  </div>
                ))}
              </TabRow>
            </div>
          )}
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        message="Your changes to this event haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingLeave(null)}
        onConfirm={confirmLeaveEditor}
      />
    </div>
  );
}
