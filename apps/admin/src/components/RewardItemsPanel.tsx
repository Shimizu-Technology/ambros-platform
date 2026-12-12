import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Gift, ImageOff, Package, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  DEFAULT_LOW_STOCK_AT,
  EMPTY_ITEM,
  formToItem,
  newItemForm,
  isRunningLow,
  itemToForm,
  suggestedSlug,
  validateItemForm,
  type ItemForm,
  type ItemFormErrors,
} from "../lib/rewardItemForm";
import { currentMediaUrl, recordPages } from "../lib/siteLinks";
import { activityWords } from "../lib/rewardPickups";
import { notifyMeWords } from "../lib/notifyMe";
import type { AdminRewardItem, AdminRewardItemsResponse } from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  SegmentedControl,
  Select,
  TextInput,
  useUnsavedChangesWarning,
} from "../ui";
import { optionLabel } from "../ui/optionLabel";
import { OpenOnSite } from "./OpenOnSite";
import { RewardItemEditor, type PreviewPhoto } from "./RewardItemEditor";

type KindFilter = "all" | "merch" | "raffle";

/** Used when the API doesn't send its list (it always does today). */
const DEFAULT_RESTOCK_REASONS = [
  { id: "shipment_received", label: "Shipment received" },
  { id: "damaged", label: "Damaged" },
  { id: "event_giveaway", label: "Event giveaway" },
  { id: "count_fix", label: "Inventory count fix" },
  { id: "other", label: "Other" },
];
const RESTOCK_NOTE_MAX = 200;
type StockFilter = "all" | "low" | "out";
type ShownFilter = "all" | "shown" | "hidden";

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

/** The small photo in a list row: the photo members see, or a quiet placeholder. */
function Thumb({ item, platformMode }: { item: AdminRewardItem; platformMode?: string }) {
  // A chosen photo, else an older path-only photo where Current shows it from.
  const src =
    item.image?.url ?? (item.image?.path ? currentMediaUrl(item.image.path, platformMode) : null);
  return (
    <span
      className={`flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f2ece2] ${
        item.image_framed ? "" : "p-1.5"
      }`}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className={`h-full w-full ${item.image_framed ? "object-cover" : "object-contain"}`}
        />
      ) : (
        <ImageOff className="h-5 w-5 text-neutral-400" aria-hidden="true" />
      )}
    </span>
  );
}

/**
 * What counts as a change: the extra categories in any order are the same choice, and whether
 * the web address was typed by hand isn't a change of its own.
 */
function formSignature(form: ItemForm): string {
  return JSON.stringify({ ...form, slugEdited: null, alsoIn: [...form.alsoIn].sort() });
}

/** "13 in stock", "1 prize", "3 prizes". */
function stockWords(item: AdminRewardItem, qty: number): string {
  if (item.kind === "merch") return `${qty} in stock`;
  return `${qty} ${qty === 1 ? "prize" : "prizes"}`;
}

/**
 * What a drawing still needs before the live site takes entries, in one sentence: "Needs a draw
 * date, official rules and free mail-in entry before the live site takes entries."
 */
function drawingNeeds(item: AdminRewardItem): string {
  const missing = [
    item.draw_at ? null : "a draw date",
    item.official_rules_url ? null : "official rules",
    item.sase_amoe_instructions ? null : "free mail-in entry",
  ].filter((x): x is string => x !== null);
  const list =
    missing.length > 1
      ? `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`
      : missing[0];
  return `Needs ${list} before the live site takes entries.`;
}

/** One key per restock intent (8–64 letters and digits, as the API asks). */
function newRequestKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `rs${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Quick restock for one row: add or take away a number, applied to the stock the server has.
 * One request key per intent: a retry of the same change (a lost answer, a double tap) sends the
 * same key and the API applies it once; changing the amount or Add/Take away starts a new one.
 */
function RestockForm({
  item,
  reasons,
  onDone,
  onStock,
  onCancel,
  api,
}: {
  item: AdminRewardItem;
  /** The "Why?" choices, from the API. */
  reasons: { id: string; label: string }[];
  api: AdminApiClient;
  onDone: (updated: AdminRewardItem, note: string) => void;
  /** The server's stock when it refused (more taken away than is left). */
  onStock: (qty: number) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  // Synchronous, so a second tap before React re-renders can't send a second request.
  const inFlight = useRef(false);
  const requestKey = useRef<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const n = amount.trim();
    const badAmount = !/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 10_000;
    const missingReason = !reason;
    const missingNote = reason === "other" && !note.trim();
    setError(badAmount ? "Enter a whole number from 1 to 10,000." : null);
    setReasonError(missingReason ? "Pick why the stock is changing." : null);
    setNoteError(missingNote ? "Add a short note to say why." : null);
    if (badAmount || missingReason || missingNote) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const change = mode === "add" ? Number(n) : -Number(n);
    requestKey.current ??= newRequestKey();
    try {
      const res = await api.restockRewardItem(item.id, change, requestKey.current, {
        reason,
        note: note.trim() || undefined,
      });
      requestKey.current = null;
      const now = res.reward_item.stock_qty;
      onDone(
        res.reward_item,
        `${change > 0 ? `Added ${change}` : `Took away ${-change}`}. Now ${stockWords(res.reward_item, now)}.`,
      );
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "stock_below_zero") {
        const left = Number(err.details?.stock_qty?.[0]);
        if (Number.isInteger(left) && left >= 0) onStock(left);
      }
      // The API's reason and note refusals go under their own fields.
      const field =
        err instanceof AdminApiError && err.details?.reason
          ? "reason"
          : err instanceof AdminApiError && err.details?.note
            ? "note"
            : null;
      const text = message(err, "That didn't work. Try again.");
      if (field === "reason") setReasonError(text);
      else if (field === "note") setNoteError(text);
      else setError(text);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      noValidate
      className="mt-3 space-y-3 rounded-lg border border-hairline bg-neutral-50 p-3"
      aria-label={`Restock ${item.title}`}
      data-testid="restock-form"
    >
      <p className="text-sm text-neutral-700">
        Now {stockWords(item, item.stock_qty)}.{" "}
        {mode === "add"
          ? "What you add goes on top of whatever the stock is when you save, so pickups booked meanwhile still count."
          : "What you take away comes off whatever the stock is when you save. It can't go below zero."}
      </p>
      {/* Locked while a restock is out, so its intent (and its key) can't change under it. */}
      <fieldset disabled={busy} className="space-y-3">
        <SegmentedControl
          label="Add or take away"
          options={[
            { value: "add", label: "Add" },
            { value: "remove", label: "Take away" },
          ]}
          value={mode}
          onChange={(next) => {
            requestKey.current = null;
            setMode(next);
          }}
          name={`restock-mode-${item.id}`}
          disabled={busy}
        />
        <Field label="Why?" error={reasonError}>
          <Select
            className="sm:max-w-72"
            value={reason}
            onChange={(e) => {
              requestKey.current = null;
              setReason(e.target.value);
              setReasonError(null);
            }}
          >
            <option value="">Pick a reason</option>
            {reasons.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={reason === "other" ? "Note" : "Note (optional)"}
          help="A few words that show in the activity log."
          error={noteError}
        >
          <TextInput
            maxLength={RESTOCK_NOTE_MAX}
            value={note}
            onChange={(e) => {
              requestKey.current = null;
              setNote(e.target.value);
              setNoteError(null);
            }}
          />
        </Field>
        <Field label={mode === "add" ? "How many to add" : "How many to take away"} error={error}>
          <TextInput
            type="number"
            inputMode="numeric"
            min={1}
            className="tabular-nums sm:max-w-40"
            value={amount}
            onChange={(e) => {
              requestKey.current = null;
              setAmount(e.target.value);
            }}
            autoFocus
          />
        </Field>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…">
          Update stock
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

interface RewardItemsPanelProps {
  api: AdminApiClient;
  canManage: boolean;
  /** Tells the screen whether the editor holds unsaved changes (it asks before switching tabs). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Opens the Pickups list filtered to this item (slice R5); left out without access to it. */
  onShowPickups?: (itemId: number, status: string) => void;
}

/** What to do once staff confirm they're leaving unsaved changes. */
type Leave =
  { kind: "close" } | { kind: "edit"; item: AdminRewardItem | null; newKind: ItemForm["kind"] };

/**
 * The Rewards shop's items (slice R1a): a searchable, filterable list with photos, stock with the
 * Overview's low-stock highlight, a quick relative restock, and the item editor with its live
 * member preview. Unsaved edits are never dropped without asking.
 */
export function RewardItemsPanel({
  api,
  canManage,
  onDirtyChange,
  onShowPickups,
}: RewardItemsPanelProps) {
  const [data, setData] = useState<AdminRewardItemsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    // A full load brings its own brand list: an older brands-only reply mustn't replace it.
    brandsLatest.current += 1;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listRewardItems();
      if (id === latest.current) setData(res);
    } catch (err) {
      if (id === latest.current) setError(message(err, "We couldn't load the Rewards shop."));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  // Only the brand list, after staff come back from Brands: an open editor keeps everything else.
  // Only the newest reply is applied, so an older one never puts back a list without a new brand.
  const brandsLatest = useRef(0);
  const refreshBrands = useCallback(async () => {
    const id = ++brandsLatest.current;
    try {
      const res = await api.listRewardItems();
      if (id !== brandsLatest.current) return;
      setData((prev) => (prev ? { ...prev, eligible_brands: res.eligible_brands } : res));
    } catch {
      // The list stays as it was; Refresh brands tries again.
    }
  }, [api]);

  // The item sheet says "one of N stores": the stores members can book, counted by the API with
  // the list (PickupStore.bookable). Unknown (null) until the list loads, or when it failed.
  const storeCount = data ? (data.bookable_store_count ?? null) : null;

  const manage = canManage && data?.can_manage !== false;
  const lowAt = data?.low_stock_at ?? DEFAULT_LOW_STOCK_AT;

  // ---- the editor ----
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<ItemForm>(EMPTY_ITEM);
  const [baseline, setBaseline] = useState<ItemForm>(EMPTY_ITEM);
  // After a Save with problems, each field shows its message, and it goes as soon as it's fixed.
  const [checked, setChecked] = useState(false);
  const [submitAttempt, setSubmitAttempt] = useState(0);
  const check = (f: ItemForm): ItemFormErrors =>
    validateItemForm(f, {
      descriptionMax: data?.description_max,
      needsCheck: data?.prize_check_required,
      // Like the API: an older description (with HTML, or long) never blocks an unrelated save.
      descriptionChanged:
        editingId === "new" || f.description.trim() !== baseline.description.trim(),
    });
  const errors: ItemFormErrors = checked ? check(form) : {};
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  // A save refused because the item changed meanwhile (409 stale_item): staff reload the latest
  // version on purpose and reapply their edit; the old stock is never written back silently.
  const [stale, setStale] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [editingBrand, setEditingBrand] = useState<AdminRewardItem["brand"]>(null);
  const [previewPhoto, setPreviewPhoto] = useState<PreviewPhoto>({ src: null, alt: "" });
  const [leave, setLeave] = useState<Leave | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const dirty = editingId !== null && formSignature(form) !== formSignature(baseline);
  useUnsavedChangesWarning(dirty);
  // A layout effect, so the screen knows before the next click whether a tab switch must ask.
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  function openEditor(item: AdminRewardItem | null, newKind: ItemForm["kind"] = "merch") {
    const next = item ? itemToForm(item) : newItemForm(newKind, data?.categories ?? []);
    setFormError(null);
    setChecked(false);
    setToast(null);
    setEditingId(item ? item.id : "new");
    setForm(next);
    setBaseline(next);
    setOpenedAt(item ? item.updated_at : null);
    setEditingBrand(item?.brand ?? null);
    setPreviewPhoto({ src: item?.image?.url ?? null, alt: item?.image?.alt ?? "" });
    setStale(false);
  }

  function closeEditor() {
    setEditingId(null);
    setChecked(false);
    setFormError(null);
    setStale(false);
  }

  // No switching editors while a save is out: its completion belongs to the editor that sent it.
  // `newKind`: the type a new item starts as (the button staff pressed); it never changes after.
  function requestEdit(item: AdminRewardItem | null, newKind: ItemForm["kind"] = "merch") {
    if (saving || recovering) return;
    if (dirty) setLeave({ kind: "edit", item, newKind });
    else openEditor(item, newKind);
  }

  function requestClose() {
    if (dirty) setLeave({ kind: "close" });
    else closeEditor();
  }

  function confirmLeave() {
    const next = leave;
    setLeave(null);
    if (!next) return;
    if (next.kind === "close") closeEditor();
    else openEditor(next.item, next.newKind);
  }

  const change = (patch: Partial<ItemForm>) =>
    setForm((prev) => {
      const next = { ...prev, ...patch };
      // A new item's web address follows its name until staff change it themselves.
      if (editingId === "new" && patch.title !== undefined && !next.slugEdited) {
        next.slug = suggestedSlug(next.title, data?.reward_items ?? []);
      }
      return next;
    });
  async function save() {
    if (saving || editingId === null) return;
    const found = check(form);
    if (Object.keys(found).length > 0) {
      setChecked(true);
      setSubmitAttempt((n) => n + 1);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = formToItem(form);
      if (editingId === "new") await api.createRewardItem(payload);
      else
        await api.updateRewardItem(editingId, {
          ...payload,
          ...(openedAt ? { expected_updated_at: openedAt } : {}),
        });
      closeEditor();
      setToast(`Saved “${payload.title}”.`);
      await load();
    } catch (err) {
      setStale(err instanceof AdminApiError && err.code === "stale_item");
      setFormError(message(err, "We couldn't save the item. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function loadLatest() {
    if (typeof editingId !== "number" || recovering) return;
    setRecovering(true);
    try {
      const fresh = await api.listRewardItems();
      setData(fresh);
      const found = fresh.reward_items.find((i) => i.id === editingId);
      if (!found) {
        setFormError("This item no longer exists.");
        return;
      }
      const next = itemToForm(found);
      setForm(next);
      setBaseline(next);
      setOpenedAt(found.updated_at);
      setEditingBrand(found.brand);
      setPreviewPhoto({ src: found.image?.url ?? null, alt: found.image?.alt ?? "" });
      setStale(false);
      setFormError(
        "We loaded the latest version (its stock may have changed). Make your change again and save.",
      );
    } catch (err) {
      setFormError(message(err, "We couldn't load the latest version."));
    } finally {
      setRecovering(false);
    }
  }

  // ---- the list ----
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [stock, setStock] = useState<StockFilter>("all");
  const [shown, setShown] = useState<ShownFilter>("all");
  const [restockId, setRestockId] = useState<number | null>(null);
  const [rowNote, setRowNote] = useState<{ id: number; text: string } | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminRewardItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const all = useMemo(() => data?.reward_items ?? [], [data]);
  const categoryList = useMemo(() => data?.categories ?? [], [data]);
  // The category's name as staff set it (the slug only if the list doesn't have it).
  const categoryName = (item: AdminRewardItem) =>
    categoryList.find((c) => c.id === item.category_id || c.slug === item.category)?.name ??
    item.category;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((item) => {
      if (q) {
        const text = `${item.title} ${item.short_name} ${item.brand?.name ?? ""}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      if (
        category !== "all" &&
        String(item.category_id) !== category &&
        !(item.also_in_ids ?? []).some((id) => String(id) === category)
      )
        return false;
      if (kind !== "all" && item.kind !== kind) return false;
      if (stock === "low" && !isRunningLow(item, lowAt)) return false;
      if (stock === "out" && !(item.kind === "merch" && item.stock_qty <= 0)) return false;
      if (shown === "shown" && !item.active) return false;
      if (shown === "hidden" && item.active) return false;
      return true;
    });
  }, [all, query, category, kind, stock, shown, lowAt]);
  const filtering =
    query.trim() !== "" ||
    category !== "all" ||
    kind !== "all" ||
    stock !== "all" ||
    shown !== "all";

  function clearFilters() {
    setQuery("");
    setCategory("all");
    setKind("all");
    setStock("all");
    setShown("all");
  }

  function replaceItem(updated: AdminRewardItem) {
    setData((prev) =>
      prev
        ? {
            ...prev,
            reward_items: prev.reward_items.map((i) => (i.id === updated.id ? updated : i)),
          }
        : prev,
    );
  }

  async function remove() {
    const item = confirmDelete;
    if (!item || deleting) return;
    setDeleting(true);
    setRowError(null);
    try {
      await api.deleteRewardItem(item.id);
      setConfirmDelete(null);
      // The item open in the editor is gone: close the editor, nothing left to save.
      if (editingId === item.id) closeEditor();
      if (restockId === item.id) setRestockId(null);
      await load();
    } catch (err) {
      setConfirmDelete(null);
      setRowError(message(err, "We couldn't delete the item."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="reward-items-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-neutral-600">
          Merch is picked up at a store. A prize drawing entry is a chance to win, and shows “
          {data?.raffle_notice ?? "Demo — Official Rules / AMOE required before live launch"}” until
          its rules are ready. Tobacco brands can’t be used. Stock never goes below zero.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
            Refresh
          </Button>
          {manage ? (
            <>
              <Button
                variant="primary"
                icon={<Plus className="h-4 w-4" />}
                disabled={saving || recovering}
                onClick={() => requestEdit(null, "merch")}
              >
                Add merch item
              </Button>
              <Button
                variant="primary"
                icon={<Gift className="h-4 w-4" />}
                disabled={saving || recovering}
                onClick={() => requestEdit(null, "raffle")}
              >
                Add prize drawing
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {manage && editingId !== null ? (
        <RewardItemEditor
          // A new editor (and its folded sections) for each item.
          key={editingId === "new" ? `new-${form.kind}` : editingId}
          submitAttempt={submitAttempt}
          api={api}
          isNew={editingId === "new"}
          form={form}
          errors={errors}
          onChange={change}
          data={data}
          editingBrand={editingBrand}
          saving={saving}
          stale={stale}
          recovering={recovering}
          formError={formError}
          previewPhoto={previewPhoto}
          onPreviewPhoto={setPreviewPhoto}
          storeCount={storeCount}
          onRetryStores={() => void load()}
          onSubmit={() => void save()}
          onCancel={requestClose}
          onLoadLatest={() => void loadLatest()}
          onRefreshBrands={() => void refreshBrands()}
        />
      ) : null}

      {toast ? (
        <div role="status">
          <InlineStatus tone="success">{toast}</InlineStatus>
        </div>
      ) : null}
      {error ? (
        <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
          {error}
        </InlineStatus>
      ) : null}
      {rowError ? <InlineStatus tone="error">{rowError}</InlineStatus> : null}

      <div
        className="grid gap-3 rounded-xl border border-hairline bg-white p-4 sm:grid-cols-2 lg:grid-cols-5"
        role="search"
        aria-label="Find items"
        data-testid="reward-item-filters"
      >
        <Field label="Search" className="sm:col-span-2 lg:col-span-1">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400"
              aria-hidden="true"
            />
            <TextInput
              type="search"
              className="pl-9"
              placeholder="Name or brand"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </Field>
        <Field label="Category to show">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {categoryList.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {optionLabel(c.name, 40)}
                {c.active ? "" : " (hidden)"}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type to show">
          <Select value={kind} onChange={(e) => setKind(e.target.value as KindFilter)}>
            <option value="all">All types</option>
            <option value="merch">Merch</option>
            <option value="raffle">Prize drawing entries</option>
          </Select>
        </Field>
        <Field label="Stock to show">
          <Select value={stock} onChange={(e) => setStock(e.target.value as StockFilter)}>
            <option value="all">Any stock</option>
            <option value="low">Running low ({lowAt} or fewer)</option>
            <option value="out">Out of stock</option>
          </Select>
        </Field>
        <Field label="Shown or hidden">
          <Select value={shown} onChange={(e) => setShown(e.target.value as ShownFilter)}>
            <option value="all">Shown and hidden</option>
            <option value="shown">Shown in the shop</option>
            <option value="hidden">Hidden</option>
          </Select>
        </Field>
      </div>
      {data ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-700">
          <p aria-live="polite" data-testid="reward-item-count">
            {filtering
              ? `Showing ${filtered.length} of ${all.length} ${all.length === 1 ? "item" : "items"}`
              : `${all.length} ${all.length === 1 ? "item" : "items"}`}
          </p>
          {filtering ? (
            <Button variant="quiet" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-hairline bg-white">
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading items…</p>
        ) : all.length === 0 ? (
          <EmptyState icon={<Package className="h-6 w-6" />}>No items in the shop yet.</EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Search className="h-6 w-6" />}
            action={<Button onClick={clearFilters}>Clear filters</Button>}
          >
            No items match. Try fewer filters.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {filtered.map((item) => {
              const merch = item.kind === "merch";
              const out = merch && item.stock_qty <= 0;
              // One rule with the filter and the Overview: shown merch at lowAt or fewer.
              const low = isRunningLow(item, lowAt);
              return (
                <li
                  key={item.id}
                  className={`px-4 py-4 sm:px-5 ${low ? "bg-amber-50" : out ? "bg-neutral-50" : ""}`}
                  data-testid="reward-item-row"
                  data-low-stock={low ? "true" : undefined}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <Thumb item={item} platformMode={data?.platform_mode} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-semibold text-neutral-950">
                        {item.title}
                        {item.brand ? (
                          <span className="font-normal text-neutral-500"> · {item.brand.name}</span>
                        ) : null}
                      </p>
                      <p className="text-sm text-neutral-600 tabular-nums">
                        {categoryName(item)} · {item.points_cost} pts
                        {merch ? "" : " an entry"} ·{" "}
                        <span
                          className={low ? "font-semibold text-amber-900" : undefined}
                          data-testid="reward-item-stock"
                        >
                          {stockWords(item, item.stock_qty)}
                        </span>
                        {item.sizes.length ? ` · ${item.sizes.join("/")}` : ""}
                      </p>
                      {activityWords(item) ? (
                        <p
                          className="text-sm font-medium text-neutral-800 tabular-nums"
                          data-testid="reward-item-activity"
                        >
                          {activityWords(item)}
                        </p>
                      ) : null}
                      {notifyMeWords(item.notify_me, "item") ? (
                        <p
                          className="text-sm font-medium text-neutral-800 tabular-nums"
                          data-testid="reward-item-notify-me"
                        >
                          {notifyMeWords(item.notify_me, "item")}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-1.5">
                        {out ? <Badge tone="danger">Out of stock</Badge> : null}
                        {low && !out ? <Badge tone="warning">Running low</Badge> : null}
                        {item.active ? <Badge tone="success">Shown</Badge> : <Badge>Hidden</Badge>}
                        {item.is_sample ? <Badge tone="warning">Sample</Badge> : null}
                        {!item.prize_content_attested && data?.prize_check_required ? (
                          <Badge tone="warning">Needs the prize check</Badge>
                        ) : null}
                      </div>
                      {item.raffle_notice ? (
                        <p className="text-sm text-amber-800">{item.raffle_notice}</p>
                      ) : null}
                      {item.kind === "raffle" &&
                      !(item.official_rules_url && item.sase_amoe_instructions && item.draw_at) ? (
                        <p className="text-sm text-neutral-600" data-testid="drawing-needs">
                          {drawingNeeds(item)}
                        </p>
                      ) : null}
                      {rowNote?.id === item.id ? (
                        <p role="status" className="text-sm font-medium text-green-800">
                          {rowNote.text}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 sm:pl-[68px]">
                    {onShowPickups && (item.activity?.redeemed || item.activity?.entries) ? (
                      <Button
                        variant="quiet"
                        onClick={() =>
                          onShowPickups(item.id, item.kind === "raffle" ? "entered" : "")
                        }
                        aria-label={`See who got ${item.title}`}
                      >
                        See who got it
                      </Button>
                    ) : null}
                    {manage ? (
                      <>
                        <Button
                          icon={<Pencil className="h-4 w-4" />}
                          disabled={saving || recovering}
                          onClick={() => requestEdit(item)}
                          aria-label={`Edit ${item.title}`}
                        >
                          Edit
                        </Button>
                        <Button
                          onClick={() => {
                            setRowNote(null);
                            setRestockId(restockId === item.id ? null : item.id);
                          }}
                          aria-expanded={restockId === item.id}
                          aria-label={`Restock ${item.title}`}
                        >
                          Restock
                        </Button>
                      </>
                    ) : null}
                    <OpenOnSite page={recordPages.rewardItem(item)} name={item.title} />
                    {manage ? (
                      <Button
                        variant="quiet"
                        icon={<Trash2 className="h-4 w-4" />}
                        onClick={() => setConfirmDelete(item)}
                        aria-label={`Delete ${item.title}`}
                      >
                        Delete
                      </Button>
                    ) : null}
                  </div>
                  {manage && restockId === item.id ? (
                    <RestockForm
                      api={api}
                      item={item}
                      reasons={data?.restock_reasons ?? DEFAULT_RESTOCK_REASONS}
                      onCancel={() => setRestockId(null)}
                      onStock={(qty) =>
                        replaceItem({
                          ...item,
                          stock_qty: qty,
                          out_of_stock: item.kind === "merch" && qty <= 0,
                        })
                      }
                      onDone={(updated, note) => {
                        replaceItem(updated);
                        setRestockId(null);
                        setRowNote({ id: updated.id, text: note });
                      }}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={leave !== null}
        title="Leave without saving?"
        message="Your changes to this item haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setLeave(null)}
        onConfirm={confirmLeave}
      />
      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete “${confirmDelete?.title ?? ""}”?`}
        message="This can't be undone. An item members have already redeemed can't be deleted: hide it instead."
        confirmLabel="Delete for good"
        cancelLabel="Keep"
        busy={deleting}
        busyLabel="Deleting…"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
