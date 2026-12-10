import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Ban, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminPickupStore,
  AdminPickupStoreInput,
  AdminPickupStoresResponse,
  AdminRewardItem,
  AdminRewardItemInput,
  AdminRewardItemsResponse,
  AdminRewardRedemption,
  AdminRewardRedemptionsResponse,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";
import { optionLabel } from "../ui/optionLabel";
import { OptionList } from "../ui/OptionList";
import { PhotoPicker } from "./PhotoPicker";
import { RewardItemPreview } from "./RewardItemPreview";
import { drawingDemoNotice } from "../lib/rewardPreview";
import { currentMediaUrl } from "../lib/siteLinks";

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
const CATEGORY_OPTIONS = ["hats", "shirts", "outdoor", "holiday"] as const;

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

// ---- items ------------------------------------------------------------------------------------

interface ItemForm {
  title: string;
  slug: string;
  shortName: string;
  description: string;
  kind: "merch" | "raffle";
  category: string;
  brandId: string;
  points: string;
  stock: string;
  limit: string;
  sizes: string;
  drawOn: string;
  /** The stored draw instant, kept as is unless staff changes the date. */
  drawAt: string | null;
  rulesUrl: string;
  freeEntry: string;
  /** An older item's typed photo file; kept until staff choose a photo. */
  imagePath: string;
  mediaId: number | null;
  imageAlt: string;
  isNew: boolean;
  onLadder: boolean;
  active: boolean;
}

const EMPTY_ITEM: ItemForm = {
  title: "",
  slug: "",
  shortName: "",
  description: "",
  kind: "merch",
  category: "hats",
  brandId: "",
  points: "100",
  stock: "10",
  limit: "",
  sizes: "",
  drawOn: "",
  drawAt: null,
  rulesUrl: "",
  freeEntry: "",
  imagePath: "",
  mediaId: null,
  imageAlt: "",
  isNew: false,
  onLadder: false,
  active: true,
};

/** The Guam calendar date (YYYY-MM-DD) of an instant. */
function guamDateOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Guam",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function itemToForm(item: AdminRewardItem): ItemForm {
  return {
    title: item.title,
    slug: item.slug,
    shortName: item.short_name,
    description: item.description ?? "",
    kind: item.kind,
    category: item.category,
    brandId: item.brand_id ? String(item.brand_id) : "",
    points: String(item.points_cost),
    stock: String(item.stock_qty),
    limit: item.per_member_limit ? String(item.per_member_limit) : "",
    sizes: item.sizes.join(", "),
    drawOn: item.draw_at ? guamDateOf(item.draw_at) : "",
    drawAt: item.draw_at,
    rulesUrl: item.official_rules_url ?? "",
    freeEntry: item.sase_amoe_instructions ?? "",
    imagePath: item.image_path ?? "",
    mediaId: item.media_id ?? null,
    imageAlt: item.image_alt ?? "",
    isNew: item.is_new,
    onLadder: item.on_ladder,
    active: item.active,
  };
}

function formToItem(form: ItemForm): AdminRewardItemInput {
  const raffle = form.kind === "raffle";
  return {
    title: form.title.trim(),
    slug: form.slug.trim(),
    short_name: form.shortName.trim(),
    description: form.description.trim() || null,
    kind: form.kind,
    category: raffle ? "raffle" : form.category,
    brand_id: form.brandId ? Number(form.brandId) : null,
    points_cost: Number(form.points),
    stock_qty: Number(form.stock),
    per_member_limit: form.limit ? Number(form.limit) : null,
    sizes: raffle
      ? []
      : form.sizes
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
    // Unchanged date: keep the stored instant. A new date: 7 PM Guam time (UTC+10).
    draw_at:
      raffle && form.drawOn
        ? form.drawAt && guamDateOf(form.drawAt) === form.drawOn
          ? form.drawAt
          : `${form.drawOn}T19:00:00+10:00`
        : null,
    official_rules_url: raffle ? form.rulesUrl.trim() || null : null,
    sase_amoe_instructions: raffle ? form.freeEntry.trim() || null : null,
    // A chosen photo replaces an older typed photo file.
    media_id: form.mediaId,
    image_path: form.mediaId !== null ? null : form.imagePath.trim() || null,
    image_alt: form.imageAlt.trim() || null,
    is_new: form.isNew,
    on_ladder: form.onLadder,
    active: form.active,
  };
}

function ItemsPanel({ api, canManage }: { api: AdminApiClient; canManage: boolean }) {
  const fetcher = useCallback(() => api.listRewardItems(), [api]);
  const { data, loading, error, load } = useLoader<AdminRewardItemsResponse>(
    fetcher,
    "Unable to load the Rewards shop.",
  );
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<ItemForm>(EMPTY_ITEM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const manage = canManage && data?.can_manage !== false;

  const [openedAt, setOpenedAt] = useState<string | null>(null);
  // A save refused because the item changed meanwhile (409 stale_item): staff reload the latest
  // version on purpose and reapply their edit; the old stock is never written back silently.
  const [stale, setStale] = useState(false);
  // While "Load latest version" is out, the editor can't switch: its answer belongs to this item.
  const [recovering, setRecovering] = useState(false);
  const [editingBrand, setEditingBrand] = useState<AdminRewardItem["brand"]>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  // The preview's photo: the saved one, then whatever staff choose in the picker.
  const [previewPhoto, setPreviewPhoto] = useState<{ src: string | null; alt: string }>({
    src: null,
    alt: "",
  });
  const [previewFramed, setPreviewFramed] = useState(false);
  // The item sheet says "one of N stores": the stores members can book, counted by the API with
  // the list (PickupStore.bookable). Unknown (null) until the list loads, or when it failed.
  const storeCount = data ? (data.bookable_store_count ?? null) : null;

  // No switching editors while a save is out: its completion belongs to the editor that sent it.
  function startEdit(item: AdminRewardItem | null) {
    if (saving || recovering) return;
    setFormError(null);
    setEditingId(item ? item.id : "new");
    setForm(item ? itemToForm(item) : EMPTY_ITEM);
    setOpenedAt(item ? item.updated_at : null);
    setEditingBrand(item?.brand ?? null);
    setPreviewPhoto({ src: item?.image?.url ?? null, alt: item?.image?.alt ?? "" });
    setPreviewFramed(item?.image_framed ?? false);
    setStale(false);
  }

  async function loadLatest() {
    if (typeof editingId !== "number" || recovering) return;
    setRecovering(true);
    try {
      const fresh = await api.listRewardItems();
      const latest = fresh.reward_items.find((i) => i.id === editingId);
      if (!latest) {
        setFormError("This item no longer exists.");
        return;
      }
      setForm(itemToForm(latest));
      setOpenedAt(latest.updated_at);
      setEditingBrand(latest.brand);
      setPreviewPhoto({ src: latest.image?.url ?? null, alt: latest.image?.alt ?? "" });
      setPreviewFramed(latest.image_framed ?? false);
      setStale(false);
      setFormError(
        "Loaded the latest version (its stock may have changed). Reapply your edit and save.",
      );
      void load();
    } catch (err) {
      setFormError(message(err, "Unable to load the latest version."));
    } finally {
      setRecovering(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || editingId === null) return;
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
      setEditingId(null);
      await load();
    } catch (err) {
      setStale(err instanceof AdminApiError && err.code === "stale_item");
      setFormError(message(err, "Unable to save the item."));
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: AdminRewardItem) {
    setRowError(null);
    setConfirmDeleteId(null);
    try {
      await api.deleteRewardItem(item.id);
      await load();
    } catch (err) {
      setRowError(message(err, "Unable to delete the item."));
    }
  }

  const set = (patch: Partial<ItemForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const raffle = form.kind === "raffle";

  return (
    <div className="space-y-4" data-testid="reward-items-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-neutral-600">
          Merch is picked up at a store; raffle items are entries in a demo draw and always show “
          {data?.raffle_notice ?? "Demo — Official Rules / AMOE required before live launch"}”.
          Tobacco brands can’t be used. Stock never goes below zero.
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
              <Plus className="h-4 w-4" aria-hidden="true" /> New item
            </button>
          ) : null}
        </div>
      </div>

      {manage && editingId !== null ? (
        <form
          onSubmit={(e) => void submit(e)}
          aria-label={editingId === "new" ? "New Rewards item" : "Edit Rewards item"}
          className="space-y-4 rounded-xl border p-5"
          style={CARD}
        >
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            {/* Locked while a save is out, so nothing typed meanwhile is lost when it closes. */}
            <fieldset disabled={saving} className="space-y-4" data-testid="item-fields">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">Title</span>
                  <input
                    required
                    maxLength={120}
                    className={INPUT}
                    value={form.title}
                    onChange={(e) => set({ title: e.target.value })}
                  />
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">Slug</span>
                  <input
                    required
                    maxLength={80}
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    className={INPUT}
                    value={form.slug}
                    onChange={(e) => set({ slug: e.target.value })}
                  />
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">
                    Short name (in “15 to the …”)
                  </span>
                  <input
                    required
                    maxLength={60}
                    className={INPUT}
                    value={form.shortName}
                    onChange={(e) => set({ shortName: e.target.value })}
                  />
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">Kind</span>
                  <select
                    className={INPUT}
                    value={form.kind}
                    onChange={(e) => {
                      const kind = e.target.value as ItemForm["kind"];
                      // Merch can't keep the Raffles category: fall back to a merch one.
                      set(
                        kind === "merch" &&
                          !(CATEGORY_OPTIONS as readonly string[]).includes(form.category)
                          ? { kind, category: "hats" }
                          : { kind },
                      );
                    }}
                  >
                    <option value="merch">Merch (store pickup)</option>
                    <option value="raffle">Raffle entry</option>
                  </select>
                </label>
                {!raffle ? (
                  <label className="space-y-1.5 text-sm">
                    <span className="font-semibold text-neutral-800">Category</span>
                    <select
                      className={INPUT}
                      value={form.category}
                      onChange={(e) => set({ category: e.target.value })}
                    >
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c} value={c}>
                          {c[0]!.toUpperCase() + c.slice(1)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="space-y-1.5 text-sm">
                    <span className="font-semibold text-neutral-800">Draw date (demo)</span>
                    <input
                      type="date"
                      className={INPUT}
                      value={form.drawOn}
                      onChange={(e) => set({ drawOn: e.target.value })}
                    />
                  </label>
                )}
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">Brand (optional)</span>
                  <select
                    className={INPUT}
                    value={form.brandId}
                    onChange={(e) => set({ brandId: e.target.value })}
                  >
                    <option value="">No brand</option>
                    {editingBrand &&
                    String(editingBrand.id) === form.brandId &&
                    !(data?.eligible_brands ?? []).some((b) => b.id === editingBrand.id) ? (
                      <option value={editingBrand.id}>
                        {optionLabel(editingBrand.name, 40)} (no longer eligible)
                      </option>
                    ) : null}
                    <OptionList
                      items={data?.eligible_brands ?? []}
                      getId={(brand) => brand.id}
                      getText={(brand) => brand.name}
                    />
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">
                    Points{raffle ? " per entry" : ""}
                  </span>
                  <input
                    required
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className={`${INPUT} tabular-nums`}
                    value={form.points}
                    onChange={(e) => set({ points: e.target.value })}
                  />
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">
                    {raffle ? "Prizes" : "In stock"}
                  </span>
                  <input
                    required
                    type="number"
                    inputMode="numeric"
                    min={0}
                    className={`${INPUT} tabular-nums`}
                    value={form.stock}
                    onChange={(e) => set({ stock: e.target.value })}
                  />
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">
                    Limit per member (optional)
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className={`${INPUT} tabular-nums`}
                    value={form.limit}
                    onChange={(e) => set({ limit: e.target.value })}
                  />
                </label>
                {!raffle ? (
                  <label className="space-y-1.5 text-sm">
                    <span className="font-semibold text-neutral-800">Sizes (comma separated)</span>
                    <input
                      className={INPUT}
                      placeholder="S, M, L, XL"
                      value={form.sizes}
                      onChange={(e) => set({ sizes: e.target.value })}
                    />
                  </label>
                ) : null}
                {raffle ? (
                  <>
                    <label className="space-y-1.5 text-sm">
                      <span className="font-semibold text-neutral-800">
                        Official rules link (https)
                      </span>
                      <input
                        type="url"
                        inputMode="url"
                        maxLength={500}
                        pattern="https://.*"
                        className={INPUT}
                        placeholder="https://…"
                        value={form.rulesUrl}
                        onChange={(e) => set({ rulesUrl: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1.5 text-sm sm:col-span-2">
                      <span className="font-semibold text-neutral-800">
                        Free entry (SASE/AMOE) instructions
                      </span>
                      <textarea
                        rows={3}
                        maxLength={4000}
                        className={INPUT}
                        value={form.freeEntry}
                        onChange={(e) => set({ freeEntry: e.target.value })}
                      />
                    </label>
                    <p className="text-xs text-neutral-600 sm:col-span-2">
                      Production refuses entries until both are filled in. Preview keeps demo
                      entries.
                    </p>
                  </>
                ) : null}
                <div className="space-y-2 sm:col-span-2">
                  <PhotoPicker
                    api={api}
                    slot="reward_item"
                    label="Photo"
                    help="Nobody under 21. Alcohol only in alcohol brand or Current Guam photos."
                    value={form.mediaId}
                    // A chosen (or removed) photo replaces the older typed file for good.
                    onChange={(id, photo) => {
                      set({ mediaId: id, imagePath: "" });
                      setPreviewPhoto({
                        src: photo ? (photo.url ?? photo.thumb_url) : null,
                        alt: photo?.alt_text ?? "",
                      });
                    }}
                    testId="reward-item-photo"
                  />
                  {form.mediaId === null && form.imagePath.trim() && (
                    <p className="text-sm text-neutral-700" data-testid="reward-item-legacy-photo">
                      This item still uses an older photo. Choosing a new photo replaces it.{" "}
                      <button
                        type="button"
                        className="inline-flex min-h-11 items-center font-semibold underline"
                        onClick={() => set({ imagePath: "" })}
                      >
                        Remove the older photo
                      </button>
                    </p>
                  )}
                </div>
                <label className="space-y-1.5 text-sm">
                  <span className="font-semibold text-neutral-800">Photo description</span>
                  <input
                    maxLength={200}
                    className={INPUT}
                    value={form.imageAlt}
                    onChange={(e) => set({ imageAlt: e.target.value })}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                {(
                  [
                    ["active", "Show in the shop"],
                    ["onLadder", "On the ladder"],
                    ["isNew", "New this week"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form[key]}
                      onChange={(e) => set({ [key]: e.target.checked } as Partial<ItemForm>)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <RewardItemPreview
              values={{
                name: form.title,
                points: form.points.trim() === "" ? null : Number(form.points),
                description: form.description,
                drawing: raffle,
                drawAt: raffle ? formToItem(form).draw_at : null,
                isNew: form.isNew,
                stock: form.stock.trim() === "" ? null : Number(form.stock),
                perMemberLimit: form.limit ? Number(form.limit) : null,
                photo: {
                  // A chosen photo, else an older path-only photo where Current shows it from.
                  src:
                    form.mediaId !== null
                      ? previewPhoto.src
                      : currentMediaUrl(form.imagePath, data?.platform_mode),
                  alt: form.imageAlt || previewPhoto.alt,
                  framed: previewFramed,
                },
                demoNotice: drawingDemoNotice({
                  drawing: raffle,
                  notice: data?.raffle_notice,
                  platformMode: data?.platform_mode,
                  rulesUrl: form.rulesUrl,
                  freeEntry: form.freeEntry,
                }),
                storeCount,
              }}
              onRetryStores={() => void load()}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
            <div className="min-w-0 flex-1" aria-live="polite">
              <ErrorLine text={formError} />
              {stale ? (
                <button
                  type="button"
                  className={`${BUTTON} mt-2`}
                  onClick={() => void loadLatest()}
                >
                  Load latest version
                </button>
              ) : null}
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
                {saving ? "Saving…" : "Save item"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {error ? <ErrorLine text={error} /> : null}
      <ErrorLine text={rowError} />
      <div className="overflow-hidden rounded-xl border" style={CARD}>
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading items…</p>
        ) : !data || data.reward_items.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">No items in the shop yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {data.reward_items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                data-testid="reward-item-row"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-semibold text-neutral-950">
                    {item.title}
                    {item.brand ? (
                      <span className="font-normal text-neutral-500"> · {item.brand.name}</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-neutral-600 tabular-nums">
                    {item.kind === "raffle" ? "Raffle" : item.category} · {item.points_cost} pts ·{" "}
                    {item.kind === "raffle"
                      ? `${item.stock_qty} prize(s)`
                      : `${item.stock_qty} in stock`}
                    {item.sizes.length ? ` · ${item.sizes.join("/")}` : ""}
                  </p>
                  {item.raffle_notice ? (
                    <p className="text-xs text-amber-800">{item.raffle_notice}</p>
                  ) : null}
                  {item.kind === "raffle" &&
                  !(item.official_rules_url && item.sase_amoe_instructions) ? (
                    <p className="text-xs text-neutral-600">
                      Needs official rules and AMOE before production takes entries.
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.kind === "merch" && item.out_of_stock ? (
                    <span className="rounded-md bg-neutral-200 px-2 py-0.5 text-[11px] font-semibold uppercase text-neutral-800">
                      Out of stock
                    </span>
                  ) : null}
                  {!item.active ? (
                    <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-neutral-700">
                      Hidden
                    </span>
                  ) : null}
                  {item.is_sample ? (
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-amber-800">
                      Sample
                    </span>
                  ) : null}
                  {manage ? (
                    <>
                      <button
                        type="button"
                        className={BUTTON}
                        disabled={saving || recovering}
                        onClick={() => startEdit(item)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                      </button>
                      {confirmDeleteId === item.id ? (
                        <>
                          <button
                            type="button"
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white"
                            onClick={() => void remove(item)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete for good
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
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label={`Delete ${item.title}`}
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
  entered: "Raffle entry",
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
            onClick={() => setTab(t.id)}
            className={`min-h-10 rounded-lg px-3 py-2 text-sm font-semibold ${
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
        <ItemsPanel api={api} canManage={canManageCatalog} />
      ) : tab === "stores" && canViewCatalog ? (
        <StoresPanel api={api} canManage={canManageCatalog} />
      ) : tab === "pickups" && canViewRedemptions ? (
        <PickupsPanel api={api} canManage={canManageRedemptions} />
      ) : null}
    </section>
  );
}
