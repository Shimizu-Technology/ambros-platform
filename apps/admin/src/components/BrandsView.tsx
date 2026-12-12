import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  ImageOff,
  EyeOff,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { namesForSlugs, readListParam, thumbSrc, writeListParam } from "../lib/contentLists";
import { Badge, Button, ListThumb, useReplyOrder } from "../ui";
import type {
  AdminBrand,
  AdminBrandCategory,
  AdminBrandInput,
  AdminBrandsServiceMarketRef,
  BranchRef,
} from "../types/admin";
import { OpenOnSite } from "./OpenOnSite";
import { recordPages } from "../lib/siteLinks";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker, PhotoWaitingBadge } from "./PhotoPicker";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";
import { ScreenHeader } from "./ScreenHeader";

interface BrandsViewProps {
  api: AdminApiClient;
}

type ActiveTab = "brands" | "divisions";

interface BrandFormState {
  id: number | null;
  brand_category_id: string;
  slug: string;
  name: string;
  supplier_name: string;
  brand_family_id: string;
  summary: string;
  tasting_notes: string;
  is_tobacco_corporate_only: boolean;
  logo_media_asset_id: number | null;
  hero_media_asset_id: number | null;
  new_until: string;
  territory_slugs: string[];
  service_market_ids: number[];
  external_url: string;
  featured: boolean;
  active: boolean;
}

// Spec v8 §4.0: beer, wine and liquor brands may show alcohol imagery (gated_alcohol scope)
// on the brands directory and their detail page. The API's brand slot enforces the rule.
const ALCOHOL_CATEGORY_SLUGS = new Set(["beer", "wine", "liquor"]);

/** "2026-12-31" as "Dec 31, 2026". */
function plainDate(isoDate: string | null): string {
  if (!isoDate) return "";
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

/** A brand that should have a logo and doesn't (tobacco listings are text only, so never). */
function needsLogo(brand: AdminBrand): boolean {
  return !brand.is_tobacco_corporate_only && !brand.logo_media_asset_id;
}

function readUrlState(): { tab: ActiveTab; category: string; q: string } {
  if (typeof window === "undefined") {
    return { tab: "brands", category: "", q: "" };
  }
  const params = new URLSearchParams(window.location.search);
  const tab = params.get("brands_tab") === "divisions" ? "divisions" : "brands";
  const category = (params.get("brand_category") ?? "").trim().toLowerCase();
  const q = params.get("brand_q") ?? "";
  return { tab, category, q };
}

function writeUrlState(next: { tab: ActiveTab; category: string; q: string }): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("brands_tab", next.tab);
  if (next.category) url.searchParams.set("brand_category", next.category);
  else url.searchParams.delete("brand_category");
  if (next.q.trim()) url.searchParams.set("brand_q", next.q.trim());
  else url.searchParams.delete("brand_q");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function createEmptyBrandForm(defaultCategory: AdminBrandCategory | null): BrandFormState {
  const slug = defaultCategory?.slug ?? "non-alcoholic";
  const isTobacco = slug === "tobacco";

  return {
    id: null,
    brand_category_id: defaultCategory ? String(defaultCategory.id) : "",
    slug: "",
    name: "",
    supplier_name: "",
    brand_family_id: "",
    summary: "",
    tasting_notes: "",
    is_tobacco_corporate_only: isTobacco,
    logo_media_asset_id: null,
    hero_media_asset_id: null,
    new_until: "",
    territory_slugs: [],
    service_market_ids: [],
    external_url: "",
    featured: false,
    active: true,
  };
}

function brandToFormState(brand: AdminBrand): BrandFormState {
  return {
    id: brand.id,
    brand_category_id: String(brand.brand_category_id),
    slug: brand.slug,
    name: brand.name,
    supplier_name: brand.supplier_name ?? "",
    brand_family_id: brand.brand_family_id ?? "",
    summary: brand.summary ?? "",
    tasting_notes: brand.tasting_notes ?? "",
    is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
    logo_media_asset_id: brand.logo_media_asset_id,
    hero_media_asset_id: brand.hero_media_asset_id,
    new_until: brand.new_until ?? "",
    territory_slugs: [...brand.territory_slugs],
    service_market_ids: [...brand.service_market_ids],
    external_url: brand.external_url ?? "",
    featured: brand.featured,
    active: brand.active,
  };
}

interface BrandEditorFormProps {
  api: AdminApiClient;
  /** The brand as saved (edit mode): its photos show while the picker loads. */
  savedBrand?: AdminBrand | null;
  mode: "create" | "edit";
  form: BrandFormState;
  setForm: React.Dispatch<React.SetStateAction<BrandFormState>>;
  categories: AdminBrandCategory[];
  branches: BranchRef[];
  serviceMarkets: AdminBrandsServiceMarketRef[];
  guamDate: string;
  saving: boolean;
  formError: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

function BrandEditorForm({
  api,
  savedBrand = null,
  mode,
  form,
  setForm,
  categories,
  branches,
  serviceMarkets,
  guamDate,
  saving,
  formError,
  onSubmit,
  onCancel,
}: BrandEditorFormProps) {
  const selectedCategory =
    categories.find((cat) => String(cat.id) === form.brand_category_id) ?? null;
  const isTobacco = selectedCategory?.slug === "tobacco";
  const isAlcohol = ALCOHOL_CATEGORY_SLUGS.has(selectedCategory?.slug ?? "");

  function handleCategoryChange(nextCategoryId: string) {
    const nextCat = categories.find((cat) => String(cat.id) === nextCategoryId) ?? null;
    const nextIsTobacco = nextCat?.slug === "tobacco";
    // Tobacco listings never carry imagery. For any other kind, the photo fields check the
    // chosen photos against the new kind's rule and take off (and explain) any that don't fit.
    setForm((prev) => {
      return {
        ...prev,
        brand_category_id: nextCategoryId,
        is_tobacco_corporate_only: nextIsTobacco,
        logo_media_asset_id: nextIsTobacco ? null : prev.logo_media_asset_id,
        hero_media_asset_id: nextIsTobacco ? null : prev.hero_media_asset_id,
        summary: nextIsTobacco ? "" : prev.summary,
        tasting_notes: nextIsTobacco ? "" : prev.tasting_notes,
        external_url: nextIsTobacco ? "" : prev.external_url,
      };
    });
  }

  const categoryId = form.brand_category_id ? Number(form.brand_category_id) : null;
  // Save waits while either photo is checked against a new kind (or that check failed), so an
  // incompatible photo is never sent.
  // (And while a new photo uploads for either field, slice M-Q1.)
  const photoHold = usePhotoSaveHold();
  const photosChecking = photoHold.holding;
  const setFieldChecking = photoHold.track;

  function toggleTerritory(slug: string) {
    setForm((prev) => {
      const exists = prev.territory_slugs.includes(slug);
      return {
        ...prev,
        territory_slugs: exists
          ? prev.territory_slugs.filter((item) => item !== slug)
          : [...prev.territory_slugs, slug],
      };
    });
  }

  function toggleServiceMarket(marketId: number) {
    setForm((prev) => {
      const exists = prev.service_market_ids.includes(marketId);
      return {
        ...prev,
        service_market_ids: exists
          ? prev.service_market_ids.filter((item) => item !== marketId)
          : [...prev.service_market_ids, marketId],
      };
    });
  }

  return (
    <form
      onSubmit={(event) => {
        if (photosChecking) {
          event.preventDefault();
          return;
        }
        onSubmit(event);
      }}
      data-testid={mode === "create" ? "create-brand-form" : `inline-edit-brand-form-${form.id}`}
      className={
        mode === "create"
          ? "rounded-xl border bg-white p-6 space-y-5"
          : "mt-4 rounded-xl border border-neutral-200 bg-neutral-50/90 p-5 space-y-5"
      }
      style={mode === "create" ? { borderColor: "var(--ambros-hairline)" } : undefined}
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h2 className="text-base font-bold text-neutral-950">
          {mode === "create" ? "New Brand Listing" : `Edit Brand: ${form.name || form.slug}`}
        </h2>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close brand form"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Division</span>
          <select
            aria-label="Division"
            required
            value={form.brand_category_id}
            onChange={(e) => handleCategoryChange(e.target.value)}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={String(cat.id)}>
                {cat.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">
            {isTobacco ? "Corporate Manufacturer Name" : "Brand Name"}
          </span>
          <input
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
            placeholder={isTobacco ? "Corporate manufacturer name" : "Brand display name"}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">URL Slug</span>
          <input
            type="text"
            required
            value={form.slug}
            onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
            placeholder="e.g. island-lager-01"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-mono text-neutral-950"
          />
        </label>

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Supplier / Corporate Group</span>
          <input
            type="text"
            value={form.supplier_name}
            onChange={(e) => setForm((prev) => ({ ...prev, supplier_name: e.target.value }))}
            placeholder="Supplier or manufacturer name"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
          />
        </label>

        {!isTobacco && (
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Brand Family Slug (optional)</span>
            <input
              type="text"
              value={form.brand_family_id}
              onChange={(e) => setForm((prev) => ({ ...prev, brand_family_id: e.target.value }))}
              placeholder="e.g. lager-family (links NA extensions)"
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-mono text-neutral-950"
            />
          </label>
        )}

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">
            New Arrival Until (Pacific/Guam date)
          </span>
          <input
            type="date"
            aria-label="New Arrival Until (Pacific/Guam date)"
            value={form.new_until}
            onChange={(e) => setForm((prev) => ({ ...prev, new_until: e.target.value }))}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm tabular-nums text-neutral-950"
          />
          {guamDate && (
            <span className="block text-[11px] text-neutral-500">
              Guam today: {guamDate} (Pacific/Guam)
            </span>
          )}
        </label>

        {!isTobacco && (
          <label className="space-y-1.5 text-sm sm:col-span-2">
            <span className="font-semibold text-neutral-800">External URL (https:// only)</span>
            <input
              type="url"
              value={form.external_url}
              onChange={(e) => setForm((prev) => ({ ...prev, external_url: e.target.value }))}
              placeholder="https://example.com"
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            />
          </label>
        )}
      </div>

      {/* Summary & Tasting Notes (omitted for Tobacco corporate-only compliance) */}
      {!isTobacco && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Summary</span>
            <textarea
              rows={2}
              value={form.summary}
              onChange={(e) => setForm((prev) => ({ ...prev, summary: e.target.value }))}
              placeholder="Brief overview for wholesale buyers."
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold text-neutral-800">Profile / Tasting Notes</span>
            <textarea
              rows={2}
              value={form.tasting_notes}
              onChange={(e) => setForm((prev) => ({ ...prev, tasting_notes: e.target.value }))}
              placeholder="Optional flavor or product notes."
              className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
            />
          </label>
        </div>
      )}

      {/* Media Asset Pickers — Hidden/Disabled for Tobacco */}
      {isTobacco ? (
        <div
          data-testid="tobacco-media-blocked-notice"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/60 p-3.5 text-xs text-red-900"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#e22526]" aria-hidden="true" />
          <span>
            Tobacco corporate-only listings cannot attach logos, product photos, or promotional
            imagery (21 CFR 1143.3 &amp; Guam 11 GCA Ch. 6).
          </span>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2" data-testid="brand-media-pickers">
          <p className="m-0 text-xs text-neutral-600 sm:col-span-2" data-testid="brand-media-rule">
            {isAlcohol
              ? "Beer, wine and liquor brands may use alcohol brand photos on the brands pages. The homepage never shows them."
              : "Only photos with no alcohol or tobacco."}
          </p>
          <PhotoPicker
            api={api}
            slot="brand"
            label="Logo"
            noneText="No logo"
            value={form.logo_media_asset_id}
            fallback={savedBrand?.logo_media ?? null}
            onChange={(id) => setForm((prev) => ({ ...prev, logo_media_asset_id: id }))}
            brandId={form.id}
            brandCategoryId={categoryId}
            onCheckingChange={setFieldChecking("logo")}
            testId="brand-logo"
            altHint={nameHint(form.name, "{name} logo")}
          />
          <PhotoPicker
            api={api}
            slot="brand"
            label="Main photo"
            noneText="No main photo"
            value={form.hero_media_asset_id}
            fallback={savedBrand?.hero_media ?? null}
            onChange={(id) => setForm((prev) => ({ ...prev, hero_media_asset_id: id }))}
            brandId={form.id}
            brandCategoryId={categoryId}
            onCheckingChange={setFieldChecking("hero")}
            testId="brand-hero"
            altHint={nameHint(form.name, "{name} photo")}
          />
        </div>
      )}

      {/* Territories & Service Markets Multi-Select */}
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="rounded-lg border border-neutral-200 bg-white p-3.5 space-y-2">
          <legend className="px-1 text-xs font-bold uppercase tracking-wider text-neutral-700">
            Island Territories
          </legend>
          <div className="flex flex-wrap gap-3">
            {branches.map((branch) => (
              <label key={branch.slug} className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.territory_slugs.includes(branch.slug)}
                  onChange={() => toggleTerritory(branch.slug)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                <span>{branch.name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {serviceMarkets.length > 0 && (
          <fieldset className="rounded-lg border border-neutral-200 bg-white p-3.5 space-y-2">
            <legend className="px-1 text-xs font-bold uppercase tracking-wider text-neutral-700">
              Export Service Markets (FSM / RMI)
            </legend>
            <div className="flex flex-wrap gap-3">
              {serviceMarkets.map((market) => (
                <label key={market.id} className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.service_market_ids.includes(market.id)}
                    onChange={() => toggleServiceMarket(market.id)}
                    className="h-4 w-4 rounded border-neutral-300"
                  />
                  <span>{market.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      {/* Status Toggles */}
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
            className="h-4 w-4 rounded border-neutral-300"
          />
          <span className="font-medium text-neutral-800">Active on public site</span>
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.featured}
            onChange={(e) => setForm((prev) => ({ ...prev, featured: e.target.checked }))}
            className="h-4 w-4 rounded border-neutral-300"
          />
          <span className="font-medium text-neutral-800">Featured brand</span>
        </label>
      </div>

      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-10 items-center rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
        >
          Cancel
        </button>
        <PhotoSaveHoldNote reason={photoHold.reason} />
        <button
          type="submit"
          disabled={saving || photosChecking}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-60"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          <span>{saving ? "Saving…" : mode === "create" ? "Create Brand" : "Save Changes"}</span>
        </button>
      </div>
    </form>
  );
}

export function BrandsView({ api }: BrandsViewProps) {
  const initialUrl = useMemo(readUrlState, []);
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialUrl.tab);
  const [categoryFilter, setCategoryFilter] = useState<string>(initialUrl.category);
  const [searchQuery, setSearchQuery] = useState<string>(initialUrl.q);
  const [missingLogoOnly, setMissingLogoOnly] = useState(
    () => readListParam("brand_logo", ["missing"] as const) === "missing",
  );

  const [brands, setBrands] = useState<AdminBrand[]>([]);
  const [categories, setCategories] = useState<AdminBrandCategory[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [serviceMarkets, setServiceMarkets] = useState<AdminBrandsServiceMarketRef[]>([]);
  const [guamDate, setGuamDate] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [creatingBrand, setCreatingBrand] = useState(false);
  const [editingBrandId, setEditingBrandId] = useState<number | null>(null);
  const [brandForm, setBrandForm] = useState<BrandFormState>(() => createEmptyBrandForm(null));
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Late replies never overwrite newer changes (one rule for every list screen).
  const replies = useReplyOrder();

  const loadAll = useCallback(async () => {
    setLoading(true);
    const result = await replies.loadLatest("*", () => api.listBrands());
    // A newer load owns the list (and the loading state).
    if (result === null) return;
    if (result.ok) {
      const brandsRes = result.value;
      setBrands(brandsRes.brands);
      setCategories(brandsRes.brand_categories);
      setBranches(brandsRes.branches);
      setServiceMarkets(brandsRes.service_markets);
      setGuamDate(brandsRes.guam_date);
    } else {
      setStatusMessage({
        kind: "error",
        text:
          result.error instanceof AdminApiError
            ? result.error.message
            : "Unable to load brands portfolio.",
      });
    }
    setLoading(false);
  }, [api, replies]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Reloads only the brand list after a save, without the loading state. A reply overtaken by a
  // newer save or toggle is dropped and fetched again. If it fails, the saved brand stays where
  // it is and the message says the save worked but the order needs a Refresh.
  const refreshBrandOrder = useCallback(
    async (saved: string) => {
      const result = await replies.loadLatest("list", () => api.listBrands());
      // null: a newer load (another save's refresh) owns the list, so this one says nothing.
      if (result === null) return;
      if (result.ok) {
        setBrands(result.value.brands);
      } else {
        setStatusMessage({
          kind: "error",
          text: `${saved} The list order didn't update. Press Refresh to see it in its place.`,
        });
      }
    },
    [api, replies],
  );

  useEffect(() => {
    writeUrlState({ tab: activeTab, category: categoryFilter, q: searchQuery });
  }, [activeTab, categoryFilter, searchQuery]);

  useEffect(() => {
    writeListParam("brand_logo", missingLogoOnly ? "missing" : null);
  }, [missingLogoOnly]);

  const missingLogoCount = useMemo(() => brands.filter(needsLogo).length, [brands]);

  const filteredBrands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return brands.filter((brand) => {
      if (categoryFilter && brand.category_slug !== categoryFilter) return false;
      if (missingLogoOnly && !needsLogo(brand)) return false;
      if (q) {
        const hay = `${brand.name} ${brand.slug} ${brand.supplier_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [brands, categoryFilter, searchQuery, missingLogoOnly]);

  function openCreateForm() {
    setEditingBrandId(null);
    setConfirmDeleteId(null);
    setFormError(null);
    const defaultCat =
      categories.find((c) => c.slug === categoryFilter) ??
      categories.find((c) => c.slug === "non-alcoholic") ??
      categories[0] ??
      null;
    setBrandForm(createEmptyBrandForm(defaultCat));
    setCreatingBrand(true);
  }

  function openEditForm(brand: AdminBrand) {
    setCreatingBrand(false);
    setConfirmDeleteId(null);
    setFormError(null);
    setBrandForm(brandToFormState(brand));
    setEditingBrandId(brand.id);
  }

  function closeForm() {
    setCreatingBrand(false);
    setEditingBrandId(null);
    setFormError(null);
  }

  async function handleSubmitBrand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setStatusMessage(null);

    const selectedCategory = categories.find((c) => String(c.id) === brandForm.brand_category_id);
    const isTobacco = selectedCategory?.slug === "tobacco";

    const payload: AdminBrandInput = {
      brand_category_id: Number.parseInt(brandForm.brand_category_id, 10),
      slug: brandForm.slug.trim(),
      name: brandForm.name.trim(),
      supplier_name: brandForm.supplier_name.trim() || null,
      brand_family_id: isTobacco ? null : brandForm.brand_family_id.trim() || null,
      summary: isTobacco ? null : brandForm.summary.trim() || null,
      tasting_notes: isTobacco ? null : brandForm.tasting_notes.trim() || null,
      is_tobacco_corporate_only: isTobacco,
      logo_media_asset_id: isTobacco ? null : brandForm.logo_media_asset_id,
      hero_media_asset_id: isTobacco ? null : brandForm.hero_media_asset_id,
      new_until: brandForm.new_until.trim() || null,
      territory_slugs: brandForm.territory_slugs,
      service_market_ids: brandForm.service_market_ids,
      external_url: isTobacco ? null : brandForm.external_url.trim() || null,
      featured: brandForm.featured,
      active: brandForm.active,
    };

    // Only a request that is really sent takes a ticket (validation above may stop here).
    replies.begin("write");
    try {
      let saved: string;
      if (brandForm.id !== null) {
        const res = await api.updateBrand(brandForm.id, payload);
        setBrands((prev) => prev.map((b) => (b.id === res.brand.id ? res.brand : b)));
        saved = `"${res.brand.name}" updated.`;
      } else {
        const res = await api.createBrand(payload);
        setBrands((prev) => [...prev, res.brand]);
        saved = `"${res.brand.name}" created.`;
      }
      setStatusMessage({ kind: "success", text: saved });
      closeForm();
      // The API owns the order (Featured first, then A to Z in the database's collation), so a
      // new name or Featured flag takes its place from a fresh list, not a browser-locale sort.
      void refreshBrandOrder(saved);
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Could not save brand.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(brand: AdminBrand) {
    replies.begin("write");
    setStatusMessage(null);
    try {
      const res = await api.updateBrand(brand.id, { active: !brand.active });
      setBrands((prev) => prev.map((b) => (b.id === res.brand.id ? res.brand : b)));
      setStatusMessage({
        kind: "success",
        text: res.brand.active
          ? `"${res.brand.name}" is now active.`
          : `"${res.brand.name}" is now hidden.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not toggle brand status.",
      });
    }
  }

  async function handleDeleteBrand(brand: AdminBrand) {
    replies.begin("write");
    setStatusMessage(null);
    try {
      await api.deleteBrand(brand.id);
      setBrands((prev) => prev.filter((b) => b.id !== brand.id));
      setConfirmDeleteId(null);
      if (editingBrandId === brand.id) {
        closeForm();
      }
      setStatusMessage({ kind: "success", text: `"${brand.name}" deleted.` });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Could not delete brand.",
      });
    }
  }

  return (
    <div className="space-y-6" data-testid="admin-brands-view">
      <ScreenHeader
        section="brands"
        actions={
          <div className="flex flex-nowrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Brand</span>
            </button>
          </div>
        }
      />

      {/* Reserved feedback slot (UI-07 — never shifts controls above/below) */}
      <div className="min-h-[44px]" aria-live="polite">
        {statusMessage && (
          <div
            role={statusMessage.kind === "error" ? "alert" : "status"}
            className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium ${
              statusMessage.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-900"
            }`}
          >
            {statusMessage.kind === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* Tab Switcher + Division Filter Scroll Row (UI-01, UX-05) */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-3">
          <button
            type="button"
            aria-pressed={activeTab === "brands"}
            onClick={() => setActiveTab("brands")}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
              activeTab === "brands"
                ? "bg-neutral-950 text-white"
                : "bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50"
            }`}
          >
            <Package className="h-4 w-4" aria-hidden="true" />
            <span>Brands ({brands.length})</span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "divisions"}
            onClick={() => setActiveTab("divisions")}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
              activeTab === "divisions"
                ? "bg-neutral-950 text-white"
                : "bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50"
            }`}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Divisions ({categories.length})</span>
          </button>
        </div>

        {activeTab === "brands" && (
          <div className="space-y-3">
            <div className="relative max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter brands by name or supplier"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search brands by name or supplier…"
                className="min-h-11 w-full rounded-lg border border-neutral-300 bg-white py-2 pl-9 pr-3 text-base text-neutral-950 sm:text-sm"
              />
            </div>

            <div
              role="group"
              aria-label="Filter by brand division"
              data-scroll-row
              className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
            >
              <button
                type="button"
                aria-pressed={categoryFilter === ""}
                onClick={() => setCategoryFilter("")}
                className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold ${
                  categoryFilter === ""
                    ? "border-neutral-950 bg-neutral-950 text-white"
                    : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                }`}
              >
                All Divisions
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.slug}
                  type="button"
                  aria-pressed={categoryFilter === cat.slug}
                  onClick={() => setCategoryFilter(cat.slug)}
                  className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold ${
                    categoryFilter === cat.slug
                      ? "border-neutral-950 bg-neutral-950 text-white"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <Button
              aria-pressed={missingLogoOnly}
              onClick={() => setMissingLogoOnly((on) => !on)}
              data-testid="brands-missing-logo-filter"
              variant={missingLogoOnly ? "primary" : "secondary"}
              icon={<ImageOff className="h-4 w-4" aria-hidden="true" />}
            >
              Missing logo ({missingLogoCount})
            </Button>
          </div>
        )}
      </div>

      {/* Create Brand Form */}
      {creatingBrand && (
        <BrandEditorForm
          api={api}
          mode="create"
          form={brandForm}
          setForm={setBrandForm}
          categories={categories}
          branches={branches}
          serviceMarkets={serviceMarkets}
          guamDate={guamDate}
          saving={saving}
          formError={formError}
          onSubmit={handleSubmitBrand}
          onCancel={closeForm}
        />
      )}

      {/* Main Content */}
      {loading ? (
        <div className="space-y-3" role="status" aria-live="polite">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-20 animate-pulse rounded-xl border border-neutral-200 bg-white"
            />
          ))}
        </div>
      ) : activeTab === "divisions" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {categories.map((cat) => (
            <div
              key={cat.slug}
              className="rounded-xl border bg-white p-5 space-y-2"
              style={{ borderColor: "var(--ambros-hairline)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-neutral-950">{cat.name}</h2>
                {cat.slug === "tobacco" ? (
                  <span className="rounded-md bg-neutral-950 px-2 py-0.5 text-xs font-semibold text-white">
                    Text-only listings
                  </span>
                ) : null}
              </div>
              {cat.description && <p className="text-sm text-neutral-700">{cat.description}</p>}
            </div>
          ))}
        </div>
      ) : filteredBrands.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-10 text-center space-y-2">
          <p className="text-base font-semibold text-neutral-950">No brands match this view</p>
          <p className="text-sm text-neutral-600">
            {missingLogoOnly && missingLogoCount === 0
              ? "Every brand has a logo."
              : "Clear the search or filters, or select “Add Brand” to add a brand."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredBrands.map((brand) => {
            const isEditingThis = editingBrandId === brand.id;
            const isConfirmingDelete = confirmDeleteId === brand.id;

            return (
              <div
                key={brand.id}
                data-testid={`admin-brand-row-${brand.slug}`}
                className="rounded-xl border bg-white p-4 sm:p-5"
                style={{ borderColor: "var(--ambros-hairline)" }}
              >
                <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-3 xl:min-w-[320px]">
                    <ListThumb
                      src={thumbSrc(brand.logo_media)}
                      fit="contain"
                      // No label when the row's own badge ("No logo yet", "Text only") already
                      // says it; a chosen logo whose file won't load says so itself.
                      emptyLabel={
                        needsLogo(brand) || brand.is_tobacco_corporate_only
                          ? null
                          : "Logo unavailable"
                      }
                      data-testid={`brand-thumb-${brand.id}`}
                    />
                    <div className="min-w-0 flex-1 space-y-1.5" data-list-content>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-neutral-950 [overflow-wrap:anywhere]">
                          {brand.name}
                        </span>
                        <Badge>{brand.category_name}</Badge>
                        {brand.is_tobacco_corporate_only && (
                          <Badge tone="danger">Text only (tobacco)</Badge>
                        )}
                        {brand.is_new_arrival && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#e22526] px-2 py-0.5 text-xs font-semibold text-white">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>New until {plainDate(brand.new_until)}</span>
                          </span>
                        )}
                        {!brand.active && <Badge tone="warning">Hidden</Badge>}
                        {needsLogo(brand) && <Badge tone="warning">No logo yet</Badge>}
                        {(brand.logo_media?.waiting_for_approval ||
                          brand.hero_media?.waiting_for_approval) && <PhotoWaitingBadge />}
                      </div>

                      <p className="text-sm text-neutral-600 [overflow-wrap:anywhere]">
                        {[
                          brand.supplier_name,
                          brand.territory_slugs.length > 0
                            ? `Islands: ${namesForSlugs(brand.territory_slugs, branches).join(", ")}`
                            : "No islands chosen",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <OpenOnSite page={recordPages.brand(brand)} name={brand.name} />
                    <Button
                      onClick={() => void handleToggleActive(brand)}
                      aria-label={brand.active ? `Hide ${brand.name}` : `Publish ${brand.name}`}
                      icon={
                        brand.active ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )
                      }
                    >
                      {brand.active ? "Hide" : "Publish"}
                    </Button>

                    <Button
                      onClick={() => openEditForm(brand)}
                      icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                    >
                      Edit
                    </Button>

                    {!isConfirmingDelete ? (
                      <Button
                        onClick={() => setConfirmDeleteId(brand.id)}
                        className="text-red-800"
                        icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                      >
                        Delete
                      </Button>
                    ) : (
                      <div
                        data-testid={`confirm-delete-brand-${brand.slug}`}
                        className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5"
                      >
                        <span className="text-sm font-semibold text-red-900">Delete?</span>
                        <Button variant="danger" onClick={() => void handleDeleteBrand(brand)}>
                          Confirm Delete
                        </Button>
                        <Button onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline edit form opens directly below the edited row (UI-07) */}
                {isEditingThis && (
                  <BrandEditorForm
                    api={api}
                    savedBrand={brand}
                    mode="edit"
                    form={brandForm}
                    setForm={setBrandForm}
                    categories={categories}
                    branches={branches}
                    serviceMarkets={serviceMarkets}
                    guamDate={guamDate}
                    saving={saving}
                    formError={formError}
                    onSubmit={handleSubmitBrand}
                    onCancel={closeForm}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
