import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { EyeOff, Eye, Pencil, Plus, RefreshCw, Store, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminPickupStore, AdminPickupStoreInput } from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  InlineStatus,
  ListRow,
  TextInput,
  Toggle,
  useUnsavedChangesWarning,
} from "../ui";

/**
 * Pickup stores (slice R5, on the UI kit). Members pick one of these, then a day and time. Each
 * row shows the pickups waiting there and the counter staff assigned to it. The web address is made
 * from the name on the server, so nobody types it. A store with pickups or staff can only be
 * hidden, never deleted; the server refuses the delete in plain words either way.
 */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type StoreForm = Omit<
  AdminPickupStoreInput,
  "pickup_slots" | "visit_window_capacity" | "closed_dates"
> & {
  pickup_slots: { start: string; end: string; rowId: number }[];
  /** Slice R4: typed text; blank means no limit. */
  visit_window_capacity: string;
  closed_dates: string[];
};

const EMPTY_STORE: StoreForm = {
  name: "",
  village: "",
  address: "",
  pickup_slots: [{ start: "", end: "", rowId: 0 }],
  pickup_weekdays: [1, 2, 3, 4, 5, 6],
  active: true,
  visit_window_capacity: "",
  closed_dates: [],
};

/** Slice R4: the most visits one pickup time takes, from 1 to 1,000; blank for no limit. */
const MAX_CAPACITY = 1000;
function parseCapacity(text: string): number | null | undefined {
  const tidy = text.trim();
  if (tidy === "") return null;
  if (!/^\d+$/.test(tidy)) return undefined;
  const value = Number(tidy);
  return value >= 1 && value <= MAX_CAPACITY ? value : undefined;
}

/** " · Closed Thu, Dec 24, 2026 and 2 more": the next closed dates from today (Guam). */
function closedSummary(dates: string[]) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Guam" });
  const ahead = dates.filter((d) => d >= today).sort();
  if (!ahead.length) return "";
  const shown = ahead.slice(0, 3).map(closedDateLabel).join("; ");
  return ` · Closed ${shown}${ahead.length > 3 ? ` and ${ahead.length - 3} more` : ""}`;
}

/** "Thu, Dec 24" for a YYYY-MM-DD date, read as a calendar date (no time zone shift). */
function closedDateLabel(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function formFor(store: AdminPickupStore | null): StoreForm {
  if (!store) return EMPTY_STORE;
  return {
    name: store.name,
    village: store.village,
    address: store.address ?? "",
    pickup_slots:
      store.pickup_slots?.map((slot, rowId) => ({ ...slot, rowId })) ?? EMPTY_STORE.pickup_slots,
    pickup_weekdays: [...store.pickup_weekdays].sort(),
    active: store.active,
    visit_window_capacity: store.visit_window_capacity?.toString() ?? "",
    closed_dates: [...(store.closed_dates ?? [])].sort(),
  };
}

/** What gets sent: blank optional text as null. */
function payloadOf(form: StoreForm): AdminPickupStoreInput {
  return {
    ...form,
    pickup_slots: form.pickup_slots.map(({ start, end }) => ({ start, end })),
    name: form.name.trim(),
    village: form.village.trim(),
    address: form.address?.trim() || null,
    visit_window_capacity: parseCapacity(form.visit_window_capacity) ?? null,
    closed_dates: [...form.closed_dates].sort(),
  };
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function PickupStoresPanel({
  api,
  canManage,
  onDirtyChange,
}: {
  api: AdminApiClient;
  canManage: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [stores, setStores] = useState<AdminPickupStore[] | null>(null);
  const [serverManage, setServerManage] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listPickupStores();
      if (id !== latest.current) return;
      setStores(res.pickup_stores);
      setServerManage(res.can_manage);
    } catch (err) {
      if (id === latest.current) setError(message(err, "We couldn't load the pickup stores."));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const manage = canManage && serverManage;
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const nextRowId = useRef(0);
  const [form, setForm] = useState<StoreForm>(EMPTY_STORE);
  const [closedDraft, setClosedDraft] = useState("");
  // What the editor opened with: an edit sends only the fields changed from it, so an untouched
  // field never overwrites another manager's change.
  const [opened, setOpened] = useState<StoreForm>(EMPTY_STORE);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminPickupStore | null>(null);
  const [pendingEdit, setPendingEdit] = useState<AdminPickupStore | "new" | "close" | null>(null);

  const dirty =
    editingId !== null && JSON.stringify(payloadOf(form)) !== JSON.stringify(payloadOf(opened));
  useUnsavedChangesWarning(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  function open(store: AdminPickupStore | "new") {
    const initial = formFor(store === "new" ? null : store);
    setEditingId(store === "new" ? "new" : store.id);
    nextRowId.current = initial.pickup_slots.length;
    setForm(initial);
    setOpened(initial);
    setClosedDraft("");
    setFormError(null);
    setNotice(null);
  }

  /** Opening another store (or closing) with unsaved changes asks first. */
  function requestOpen(next: AdminPickupStore | "new" | "close") {
    if (saving) return;
    if (dirty) {
      setPendingEdit(next);
      return;
    }
    if (next === "close") setEditingId(null);
    else open(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || editingId === null) return;
    if (form.pickup_weekdays.length === 0) {
      setFormError("Pick at least one pickup day.");
      return;
    }
    const times = [...form.pickup_slots].sort((a, b) => a.start.localeCompare(b.start));
    if (times.some(({ start, end }) => !start || !end || start >= end)) {
      setFormError("Each pickup time needs a start and a later end on the same day.");
      return;
    }
    if (times.some((slot, i) => i > 0 && times[i - 1]!.end > slot.start)) {
      setFormError("Pickup times can’t overlap.");
      return;
    }
    if (parseCapacity(form.visit_window_capacity) === undefined) {
      setFormError(
        `Most visits per time is a whole number from 1 to ${MAX_CAPACITY.toLocaleString("en-US")}, or blank for no limit.`,
      );
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = payloadOf(form);
      if (editingId === "new") {
        await api.createPickupStore(payload);
        setNotice(`Added ${payload.name}.`);
      } else {
        const base = payloadOf(opened);
        const changed = Object.fromEntries(
          Object.entries(payload).filter(
            ([key, value]) =>
              JSON.stringify(value) !== JSON.stringify(base[key as keyof AdminPickupStoreInput]),
          ),
        ) as Partial<AdminPickupStoreInput>;
        await api.updatePickupStore(editingId, changed);
        setNotice(`Saved ${payload.name}.`);
      }
      setEditingId(null);
      await load();
    } catch (err) {
      setFormError(message(err, "We couldn't save the store. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function setShown(store: AdminPickupStore, active: boolean) {
    setBusyId(store.id);
    setRowError(null);
    setNotice(null);
    try {
      await api.updatePickupStore(store.id, { active });
      setNotice(active ? `${store.name} shows to members again.` : `${store.name} is hidden.`);
      await load();
    } catch (err) {
      setRowError(message(err, "We couldn't change the store. Try again."));
    } finally {
      setBusyId(null);
    }
  }

  async function remove(store: AdminPickupStore) {
    setBusyId(store.id);
    setRowError(null);
    setNotice(null);
    try {
      await api.deletePickupStore(store.id);
      setConfirmDelete(null);
      // The store is gone: an editor still open for it closes (its changes have nowhere to go).
      if (editingId === store.id) setEditingId(null);
      setNotice(`Deleted ${store.name}.`);
      await load();
    } catch (err) {
      // In use (pickups or staff): the server says to hide it instead.
      setConfirmDelete(null);
      setRowError(message(err, "We couldn't delete the store."));
      await load();
    } finally {
      setBusyId(null);
    }
  }

  const toggleDay = (day: number) =>
    setForm((prev) => ({
      ...prev,
      pickup_weekdays: prev.pickup_weekdays.includes(day)
        ? prev.pickup_weekdays.filter((d) => d !== day)
        : [...prev.pickup_weekdays, day].sort(),
    }));

  const editor =
    manage && editingId !== null ? (
      <form
        onSubmit={(e) => void submit(e)}
        aria-label={editingId === "new" ? "New pickup store" : "Edit pickup store"}
        className="space-y-5 rounded-xl border border-hairline bg-white p-4 sm:p-5"
        data-testid="pickup-store-editor"
      >
        <fieldset disabled={saving} className="space-y-5" data-testid="store-fields">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Store name" help="Members see this name.">
              <TextInput
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              />
            </Field>
            <Field label="Village">
              <TextInput
                required
                maxLength={80}
                value={form.village}
                onChange={(e) => setForm((prev) => ({ ...prev, village: e.target.value }))}
              />
            </Field>
            <Field label="Address (optional)">
              <TextInput
                maxLength={200}
                value={form.address ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
              />
            </Field>
          </div>
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-neutral-800">Pickup times (Guam)</legend>
            <p className="text-sm text-neutral-600">
              Members can book these times on any pickup day. Existing bookings keep their original
              time.
            </p>
            {form.pickup_slots.map((slot, index) => (
              <fieldset key={slot.rowId} className="min-w-0">
                <legend className="sr-only">Pickup time {index + 1}</legend>
                <div className="flex flex-wrap items-end gap-1 sm:gap-2">
                  {(["start", "end"] as const).map((key) => (
                    <div key={key} className="min-w-0 flex-1 basis-[7.25rem]">
                      <Field label={key === "start" ? "Start" : "End"}>
                        <TextInput
                          type="time"
                          className="max-sm:px-1"
                          required
                          value={slot[key]}
                          onChange={(event) => {
                            const value = event.target.value;
                            setForm((prev) => ({
                              ...prev,
                              pickup_slots: prev.pickup_slots.map((time, i) =>
                                i === index ? { ...time, [key]: value } : time,
                              ),
                            }));
                          }}
                        />
                      </Field>
                    </div>
                  ))}
                  {form.pickup_slots.length > 1 && (
                    <IconButton
                      icon={<Trash2 className="h-4 w-4" aria-hidden />}
                      label={`Remove time ${index + 1}`}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          pickup_slots: prev.pickup_slots.filter((_, i) => i !== index),
                        }))
                      }
                    />
                  )}
                </div>
              </fieldset>
            ))}
            {form.pickup_slots.length < 12 && (
              <Button
                icon={<Plus className="h-4 w-4" />}
                onClick={() => {
                  const rowId = nextRowId.current++;
                  setForm((prev) => ({
                    ...prev,
                    pickup_slots: [...prev.pickup_slots, { start: "", end: "", rowId }],
                  }));
                }}
              >
                Add another time
              </Button>
            )}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-neutral-800">Pickup days</legend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((label, day) => (
                <label
                  key={label}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 text-[15px] has-[:checked]:border-ink has-[:checked]:bg-neutral-100"
                >
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={form.pickup_weekdays.includes(day)}
                    onChange={() => toggleDay(day)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            label="Most visits per pickup time (optional)"
            help="Leave it blank for no limit. When a time is full, members pick another one."
          >
            <TextInput
              inputMode="numeric"
              autoComplete="off"
              placeholder="No limit"
              className="max-w-xs"
              value={form.visit_window_capacity}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, visit_window_capacity: e.target.value }))
              }
            />
          </Field>
          <fieldset className="space-y-2" data-testid="store-closed-dates">
            <legend className="text-sm font-semibold text-neutral-800">Closed dates</legend>
            <p className="text-sm text-neutral-600">
              Holidays and other days with no pickups. Visits already booked on a closed date stay
              booked: rebook them from Pickups.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-40 sm:max-w-xs">
                <Field label="Add a closed date">
                  <TextInput
                    type="date"
                    value={closedDraft}
                    onChange={(e) => setClosedDraft(e.target.value)}
                  />
                </Field>
              </div>
              <Button
                icon={<Plus className="h-4 w-4" />}
                disabled={!/^\d{4}-\d{2}-\d{2}$/.test(closedDraft)}
                onClick={() => {
                  const date = closedDraft;
                  setForm((prev) =>
                    prev.closed_dates.includes(date)
                      ? prev
                      : { ...prev, closed_dates: [...prev.closed_dates, date].sort() },
                  );
                  setClosedDraft("");
                }}
              >
                Add date
              </Button>
            </div>
            {form.closed_dates.length ? (
              <ul className="flex flex-wrap gap-2">
                {form.closed_dates.map((date) => (
                  <li
                    key={date}
                    className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-neutral-300 bg-white pl-3 text-[15px]"
                  >
                    {closedDateLabel(date)}
                    <IconButton
                      icon={<Trash2 className="h-4 w-4" aria-hidden />}
                      label={`Open again on ${closedDateLabel(date)}`}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          closed_dates: prev.closed_dates.filter((d) => d !== date),
                        }))
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-neutral-600">No closed dates.</p>
            )}
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span id="store-shown-label" className="text-sm font-semibold text-neutral-800">
              Members can pick this store
            </span>
            <Toggle
              labelledBy="store-shown-label"
              checked={form.active}
              onText="Shown"
              offText="Hidden"
              onChange={(next) => setForm((prev) => ({ ...prev, active: next }))}
            />
          </div>
        </fieldset>
        {formError ? <InlineStatus tone="error">{formError}</InlineStatus> : null}
        <div className="flex flex-col-reverse gap-2 border-t border-neutral-200 pt-4 sm:flex-row sm:justify-end">
          <Button disabled={saving} onClick={() => requestOpen("close")} fullWidthOnMobile>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            loadingLabel="Saving…"
            fullWidthOnMobile
          >
            {editingId === "new" ? "Add store" : "Save store"}
          </Button>
        </div>
      </form>
    ) : null;

  const rows = useMemo(() => stores ?? [], [stores]);

  return (
    <div className="space-y-4" data-testid="pickup-stores-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[15px] text-neutral-700">
          Members pick one of these stores, then a pickup day and time. A store that has had pickups
          can be hidden but not deleted, so its history stays.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
            Refresh
          </Button>
          {manage ? (
            <Button
              variant="primary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => requestOpen("new")}
            >
              New store
            </Button>
          ) : null}
        </div>
      </div>

      {editingId === "new" ? editor : null}
      {notice ? <InlineStatus tone="success">{notice}</InlineStatus> : null}
      {rowError ? <InlineStatus tone="error">{rowError}</InlineStatus> : null}
      {error ? (
        <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
          {error}
        </InlineStatus>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-hairline bg-white">
        {loading && !stores ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading stores…</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Store className="h-6 w-6" />}>No pickup stores yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {rows.map((store) => {
              const waiting = store.waiting_pickups ?? 0;
              const staff = store.staff_count ?? 0;
              const inUse = store.in_use ?? true;
              return (
                <ListRow
                  key={store.id}
                  data-testid="pickup-store-row"
                  title={store.name}
                  badges={
                    <>
                      {store.active ? null : <Badge>Hidden</Badge>}
                      {waiting > 0 ? (
                        <Badge tone="warning">{plural(waiting, "pickup", "pickups")} waiting</Badge>
                      ) : null}
                    </>
                  }
                  meta={
                    <>
                      <p>
                        {store.village}
                        {store.address ? ` · ${store.address}` : ""}
                      </p>
                      <p>
                        {store.pickup_weekdays.map((d) => WEEKDAYS[d]).join(", ")}
                        {store.pickup_windows?.length
                          ? ` · ${store.pickup_windows.map((w) => w.label).join(", ")}`
                          : store.hours_text
                            ? ` · ${store.hours_text}`
                            : ""}
                        {store.visit_window_capacity
                          ? ` · Up to ${plural(store.visit_window_capacity, "visit", "visits")} per time`
                          : ""}
                        {closedSummary(store.closed_dates ?? [])}
                        {" · "}
                        <span data-testid="pickup-store-staff">
                          {staff === 0
                            ? "No counter staff yet"
                            : `${plural(staff, "counter staff member", "counter staff members")}`}
                        </span>
                      </p>
                    </>
                  }
                  actions={
                    manage ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          icon={<Pencil className="h-4 w-4" />}
                          disabled={saving || busyId !== null}
                          onClick={() => requestOpen(store)}
                          aria-label={`Edit ${store.name}`}
                        >
                          Edit
                        </Button>
                        <Button
                          icon={
                            store.active ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )
                          }
                          loading={busyId === store.id}
                          disabled={busyId !== null}
                          onClick={() => void setShown(store, !store.active)}
                          aria-label={`${store.active ? "Hide" : "Show"} ${store.name}`}
                        >
                          {store.active ? "Hide" : "Show"}
                        </Button>
                        {inUse ? null : (
                          <Button
                            variant="danger"
                            icon={<Trash2 className="h-4 w-4" />}
                            disabled={busyId !== null}
                            onClick={() => setConfirmDelete(store)}
                            aria-label={`Delete ${store.name}`}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    ) : undefined
                  }
                >
                  {editingId === store.id ? <div className="px-4 pb-4">{editor}</div> : null}
                </ListRow>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.name ?? "this store"}?`}
        message="It has no pickups and no staff, so nothing is lost. Members stop seeing it right away."
        confirmLabel="Delete store"
        busy={busyId !== null}
        busyLabel="Deleting…"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) void remove(confirmDelete);
        }}
      />
      <ConfirmDialog
        open={pendingEdit !== null}
        title="Leave without saving?"
        message="Your changes to this store haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingEdit(null)}
        onConfirm={() => {
          const next = pendingEdit;
          setPendingEdit(null);
          if (next === "close") setEditingId(null);
          else if (next) open(next);
        }}
      />
    </div>
  );
}
