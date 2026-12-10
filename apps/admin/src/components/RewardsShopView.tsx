import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Ban, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminPickupStore,
  AdminPickupStoreInput,
  AdminPickupStoresResponse,
  AdminRewardRedemption,
  AdminRewardRedemptionsResponse,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";
import { RewardItemsPanel } from "./RewardItemsPanel";
import { ConfirmDialog } from "../ui";

/**
 * Current Guam Rewards shop (p2.06). Items and pickup stores need `current.rewards_catalog`;
 * the pickups list needs `current.redemptions`. View-only staff see the lists with no write
 * controls; the API checks every request either way.
 */
interface RewardsShopViewProps {
  api: AdminApiClient;
  canViewCatalog: boolean;
  canManageCatalog: boolean;
  canViewRedemptions: boolean;
  canManageRedemptions: boolean;
}

type Tab = "items" | "stores" | "pickups";

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base sm:text-sm text-neutral-950";
const CARD = { backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" };
const BUTTON =
  "inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-60";
const PRIMARY =
  "inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      role="alert"
      className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      {text}
    </p>
  );
}

function useLoader<T>(fetcher: () => Promise<T>, fallback: string) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetcher();
      if (id === latest.current) setData(response);
    } catch (err) {
      if (id === latest.current) setError(message(err, fallback));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [fetcher, fallback]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, loading, error, load, setData };
}

// ---- stores -----------------------------------------------------------------------------------

const EMPTY_STORE: AdminPickupStoreInput = {
  slug: "",
  name: "",
  village: "",
  address: "",
  hours_text: "",
  pickup_weekdays: [1, 2, 3, 4, 5, 6],
  active: true,
};

function StoresPanel({ api, canManage }: { api: AdminApiClient; canManage: boolean }) {
  const fetcher = useCallback(() => api.listPickupStores(), [api]);
  const { data, loading, error, load } = useLoader<AdminPickupStoresResponse>(
    fetcher,
    "Unable to load the pickup stores.",
  );
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<AdminPickupStoreInput>(EMPTY_STORE);
  // What the editor opened with: an edit sends only the fields changed from it, so a stale
  // `active: true` (or any untouched field) never overwrites another manager's change.
  const [opened, setOpened] = useState<AdminPickupStoreInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const manage = canManage && data?.can_manage !== false;

  function startEdit(store: AdminPickupStore | null) {
    if (saving) return;
    setFormError(null);
    setEditingId(store ? store.id : "new");
    const initial: AdminPickupStoreInput = store
      ? {
          slug: store.slug,
          name: store.name,
          village: store.village,
          address: store.address ?? "",
          hours_text: store.hours_text ?? "",
          pickup_weekdays: store.pickup_weekdays,
          active: store.active,
        }
      : EMPTY_STORE;
    setOpened(store ? initial : null);
    setForm(
      store
        ? {
            slug: store.slug,
            name: store.name,
            village: store.village,
            address: store.address ?? "",
            hours_text: store.hours_text ?? "",
            pickup_weekdays: store.pickup_weekdays,
            active: store.active,
          }
        : EMPTY_STORE,
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || editingId === null) return;
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        ...form,
        address: form.address || null,
        hours_text: form.hours_text || null,
      };
      if (editingId === "new") await api.createPickupStore(payload);
      else {
        const base = opened
          ? { ...opened, address: opened.address || null, hours_text: opened.hours_text || null }
          : null;
        const changed = Object.fromEntries(
          Object.entries(payload).filter(
            ([key, value]) =>
              !base || JSON.stringify(value) !== JSON.stringify(base[key as keyof typeof base]),
          ),
        ) as Partial<AdminPickupStoreInput>;
        await api.updatePickupStore(editingId, changed);
      }
      setEditingId(null);
      await load();
    } catch (err) {
      setFormError(message(err, "Unable to save the store."));
    } finally {
      setSaving(false);
    }
  }

  async function removeStore(store: AdminPickupStore) {
    setRowError(null);
    setConfirmDeleteId(null);
    try {
      await api.deletePickupStore(store.id);
      await load();
    } catch (err) {
      // In use (pickups or staff): the server says so; turning the store off is the alternative.
      setRowError(message(err, "Unable to delete the store."));
    }
  }

  const toggleDay = (day: number) =>
    setForm((prev) => ({
      ...prev,
      pickup_weekdays: prev.pickup_weekdays.includes(day)
        ? prev.pickup_weekdays.filter((d) => d !== day)
        : [...prev.pickup_weekdays, day].sort(),
    }));

  return (
    <div className="space-y-4" data-testid="pickup-stores-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-neutral-600">
          Members pick one of these stores, then a pickup day and time. Turn a store off instead of
          deleting it once it has pickups.
        </p>
        <div className="flex gap-2">
          <button type="button" className={BUTTON} onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
          </button>
          {manage ? (
            <button
              type="button"
              className={PRIMARY}
              style={{ backgroundColor: "var(--ambros-crimson)" }}
              onClick={() => startEdit(null)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> New store
            </button>
          ) : null}
        </div>
      </div>

      {manage && editingId !== null ? (
        <form
          onSubmit={(e) => void submit(e)}
          aria-label={editingId === "new" ? "New pickup store" : "Edit pickup store"}
          className="space-y-4 rounded-xl border p-5"
          style={CARD}
        >
          <fieldset disabled={saving} className="space-y-4" data-testid="store-fields">
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ["name", "Name", true],
                  ["slug", "Slug", true],
                  ["village", "Village", true],
                  ["address", "Address", false],
                  ["hours_text", "Pickup hours", false],
                ] as const
              ).map(([key, label, required]) => (
                <label key={key} className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">{label}</span>
                  <input
                    required={required}
                    className={INPUT}
                    value={form[key] ?? ""}
                    onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                </label>
              ))}
            </div>
            <fieldset className="space-y-1.5 text-sm">
              <legend className="font-semibold text-neutral-800">Pickup days</legend>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((label, day) => (
                  <label key={label} className="inline-flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.pickup_weekdays.includes(day)}
                      onChange={() => toggleDay(day)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="inline-flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
              />
              Taking pickups
            </label>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
            <div className="min-w-0 flex-1" aria-live="polite">
              <ErrorLine text={formError} />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={BUTTON}
                disabled={saving}
                onClick={() => setEditingId(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={PRIMARY}
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                {saving ? "Saving…" : "Save store"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      <ErrorLine text={rowError} />
      {error ? <ErrorLine text={error} /> : null}
      <div className="overflow-hidden rounded-xl border" style={CARD}>
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading stores…</p>
        ) : !data || data.pickup_stores.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">No pickup stores yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {data.pickup_stores.map((store) => (
              <li
                key={store.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                data-testid="pickup-store-row"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-semibold text-neutral-950">
                    {store.name}
                    <span className="font-normal text-neutral-500"> · {store.village}</span>
                  </p>
                  <p className="text-xs text-neutral-600">
                    {store.pickup_weekdays.map((d) => WEEKDAYS[d]).join(", ")}
                    {store.hours_text ? ` · ${store.hours_text}` : ""}
                    {store.address ? ` · ${store.address}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!store.active ? (
                    <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-neutral-700">
                      Off
                    </span>
                  ) : null}
                  {manage ? (
                    <>
                      <button
                        type="button"
                        className={BUTTON}
                        disabled={saving}
                        onClick={() => startEdit(store)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                      </button>
                      {confirmDeleteId === store.id ? (
                        <>
                          <button
                            type="button"
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white"
                            onClick={() => void removeStore(store)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete store
                          </button>
                          <button
                            type="button"
                            className={BUTTON}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={BUTTON}
                          onClick={() => setConfirmDeleteId(store.id)}
                          aria-label={`Delete ${store.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                        </button>
                      )}
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---- pickups ----------------------------------------------------------------------------------

const STATUS_LABEL: Record<AdminRewardRedemption["status"], string> = {
  pending_pickup: "Pending pickup",
  fulfilled: "Picked up",
  cancelled: "Cancelled",
  expired: "Expired",
  entered: "Prize drawing entry",
  no_show: "No-show",
};

function PickupsPanel({ api, canManage }: { api: AdminApiClient; canManage: boolean }) {
  const [status, setStatus] = useState("pending_pickup");
  // Confirmation-code search reaches pickups past the newest 200 the list shows.
  const [codeInput, setCodeInput] = useState("");
  const [query, setQuery] = useState("");
  // Each result carries the filter it was loaded for: rows (and their Cancel actions) show only
  // under that same filter, never under one whose own request is still loading or failed.
  const filterKey = `${status}|${query}`;
  const fetcher = useCallback(
    async () => ({
      ...(await api.listRewardRedemptions({ status, ...(query ? { q: query } : {}) })),
      key: `${status}|${query}`,
    }),
    [api, status, query],
  );
  const {
    data: loaded,
    loading,
    error,
    load,
    setData,
  } = useLoader<AdminRewardRedemptionsResponse & { key: string }>(
    fetcher,
    "Unable to load pickups.",
  );
  const data = loaded && loaded.key === filterKey ? loaded : null;
  // A cancel that finishes after the filter changed reloads the filter showing now.
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const manage = canManage && data?.can_manage !== false;

  async function cancel(redemption: AdminRewardRedemption) {
    setBusyId(redemption.id);
    setRowError(null);
    try {
      const res = await api.cancelRewardRedemption(redemption.id);
      setConfirmId(null);
      // Show the refund at once, even if the reload below fails: the row is no longer pending.
      const updated = res.reward_redemption;
      setData((prev) =>
        prev
          ? {
              ...prev,
              reward_redemptions: prev.reward_redemptions.flatMap((r) =>
                r.id !== updated.id ? [r] : !status || status === updated.status ? [updated] : [],
              ),
            }
          : prev,
      );
      await latestLoad.current();
    } catch (err) {
      setRowError(message(err, "Unable to cancel the pickup."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4" data-testid="reward-redemptions-panel">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Show</span>
          <select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(codeInput.trim().toUpperCase());
          }}
        >
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Confirmation code</span>
            <input
              className={INPUT}
              placeholder="CG-XXXXXX"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
            />
          </label>
          <button type="submit" className={BUTTON}>
            Find
          </button>
        </form>
        <button type="button" className={BUTTON} onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
        </button>
      </div>
      <p className="text-sm text-neutral-600">
        Members show as a masked reference only. Cancelling a pending pickup gives the member’s
        points back and puts the item back in stock. Uncollected pickups expire 7 days after their
        window on their own.
      </p>
      {error ? <ErrorLine text={error} /> : null}
      <ErrorLine text={rowError} />
      <div className="overflow-hidden rounded-xl border" style={CARD}>
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading pickups…</p>
        ) : !data || data.reward_redemptions.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">Nothing here right now.</p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {data.reward_redemptions.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                data-testid="reward-redemption-row"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold text-neutral-950 tabular-nums">
                    {r.confirmation_code}
                    <span className="font-normal text-neutral-500">
                      {" "}
                      · {r.item.title}
                      {r.selected_size ? ` · ${r.selected_size}` : ""}
                    </span>
                  </p>
                  <p className="text-xs text-neutral-600 tabular-nums">
                    {r.member_reference} · {r.points_spent} pts
                    {r.pickup_store
                      ? ` · ${r.pickup_store.name} · ${r.pickup_date} ${r.pickup_window_label ?? ""}`
                      : ` · ${r.entries} entr${r.entries === 1 ? "y" : "ies"}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-neutral-700">
                    {STATUS_LABEL[r.status]}
                  </span>
                  {manage && r.status === "pending_pickup" ? (
                    confirmId === r.id ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => void cancel(r)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          {busyId === r.id ? "Cancelling…" : "Cancel and refund"}
                        </button>
                        <button type="button" className={BUTTON} onClick={() => setConfirmId(null)}>
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className={BUTTON}
                        // One cancellation at a time: a second waits until the first settles.
                        disabled={busyId !== null}
                        onClick={() => setConfirmId(r.id)}
                      >
                        Cancel pickup
                      </button>
                    )
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function RewardsShopView({
  api,
  canViewCatalog,
  canManageCatalog,
  canViewRedemptions,
  canManageRedemptions,
}: RewardsShopViewProps) {
  const tabs: { id: Tab; label: string }[] = [
    ...(canViewCatalog
      ? [
          { id: "items" as const, label: "Items" },
          { id: "stores" as const, label: "Pickup stores" },
        ]
      : []),
    ...(canViewRedemptions ? [{ id: "pickups" as const, label: "Pickups" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "items");
  // The item editor's unsaved changes: switching away asks first.
  const [itemsDirty, setItemsDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<Tab | null>(null);
  const chooseTab = (next: Tab) => {
    if (next === tab) return;
    if (tab === "items" && itemsDirty) setPendingTab(next);
    else setTab(next);
  };

  return (
    <section className="space-y-6" data-testid="rewards-shop-view">
      <ScreenHeader section="rewards_shop" />
      {/* Plain buttons (normal Tab and Enter), not an ARIA tablist that would promise arrow keys. */}
      <div role="group" aria-label="Rewards shop sections" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            data-section-button
            aria-pressed={tab === t.id}
            onClick={() => chooseTab(t.id)}
            className={`min-h-11 rounded-lg px-3 py-2 text-sm font-semibold ${
              tab === t.id
                ? "bg-neutral-900 text-white"
                : "border border-neutral-300 text-neutral-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "items" && canViewCatalog ? (
        <RewardItemsPanel api={api} canManage={canManageCatalog} onDirtyChange={setItemsDirty} />
      ) : tab === "stores" && canViewCatalog ? (
        <StoresPanel api={api} canManage={canManageCatalog} />
      ) : tab === "pickups" && canViewRedemptions ? (
        <PickupsPanel api={api} canManage={canManageRedemptions} />
      ) : null}
      <ConfirmDialog
        open={pendingTab !== null}
        title="Leave without saving?"
        message="Your changes to this item haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingTab(null)}
        onConfirm={() => {
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
          setItemsDirty(false);
        }}
      />
    </section>
  );
}
