import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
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
import type {
  AdminBrand,
  AdminBrandCategory,
  AdminBrandInput,
  AdminBrandsServiceMarketRef,
  AdminMediaAsset,
  BranchRef,
} from "../types/admin";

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
  age_gate_21: boolean;
  is_tobacco_corporate_only: boolean;
  logo_media_asset_id: string;
  hero_media_asset_id: string;
  new_until: string;
  territory_slugs: string[];
  service_market_ids: number[];
  external_url: string;
  featured: boolean;
  sort_order: string;
  active: boolean;
  age_gate_override_reason: string;
  originalAgeGate21: boolean;
  originalCategorySlug: string | null;
}

const MAX_SORT_ORDER = 2_147_483_647;
const OPEN_MEDIA_SCOPES = new Set(["open_corporate", "archival_corporate"]);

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
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function createEmptyBrandForm(defaultCategory: AdminBrandCategory | null): BrandFormState {
  const slug = defaultCategory?.slug ?? "non-alcoholic";
  const isTobacco = slug === "tobacco";
  // All new brands default to age_gate_21 = true for compliance safety; unlocking requires Super Admin + audit reason.
  const defaultGate = true;

  return {
    id: null,
    brand_category_id: defaultCategory ? String(defaultCategory.id) : "",
    slug: "",
    name: "",
    supplier_name: "",
    brand_family_id: "",
    summary: "",
    tasting_notes: "",
    age_gate_21: defaultGate,
    is_tobacco_corporate_only: isTobacco,
    logo_media_asset_id: "",
    hero_media_asset_id: "",
    new_until: "",
    territory_slugs: [],
    service_market_ids: [],
    external_url: "",
    featured: false,
    sort_order: "10",
    active: true,
    age_gate_override_reason: "",
    originalAgeGate21: true,
    originalCategorySlug: null,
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
    age_gate_21: brand.age_gate_21,
    is_tobacco_corporate_only: brand.is_tobacco_corporate_only,
    logo_media_asset_id:
      brand.logo_media_asset_id === null ? "" : String(brand.logo_media_asset_id),
    hero_media_asset_id:
      brand.hero_media_asset_id === null ? "" : String(brand.hero_media_asset_id),
    new_until: brand.new_until ?? "",
    territory_slugs: [...brand.territory_slugs],
    service_market_ids: [...brand.service_market_ids],
    external_url: brand.external_url ?? "",
    featured: brand.featured,
    sort_order: String(brand.sort_order),
    active: brand.active,
    age_gate_override_reason: "",
    originalAgeGate21: brand.age_gate_21,
    originalCategorySlug: brand.category_slug,
  };
}

interface BrandEditorFormProps {
  mode: "create" | "edit";
  form: BrandFormState;
  setForm: React.Dispatch<React.SetStateAction<BrandFormState>>;
  categories: AdminBrandCategory[];
  branches: BranchRef[];
  serviceMarkets: AdminBrandsServiceMarketRef[];
  mediaAssets: AdminMediaAsset[];
  canOverrideAgeGate: boolean;
  guamDate: string;
  saving: boolean;
  formError: string | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

function BrandEditorForm({
  mode,
  form,
  setForm,
  categories,
  branches,
  serviceMarkets,
  mediaAssets,
  canOverrideAgeGate,
  guamDate,
  saving,
  formError,
  onSubmit,
  onCancel,
}: BrandEditorFormProps) {
  const selectedCategory =
    categories.find((cat) => String(cat.id) === form.brand_category_id) ?? null;
  const isRegulated = selectedCategory?.regulated_category === true;
  const isTobacco = selectedCategory?.slug === "tobacco";
  const isNonAlcoholic = selectedCategory?.slug === "non-alcoholic";

  // Whether setting age_gate_21 = false in this submission counts as a privileged unlock requiring an audit reason
  const needsOverrideAuditReason =
    !isRegulated &&
    form.age_gate_21 === false &&
    (mode === "create" ||
      form.originalAgeGate21 === true ||
      (isNonAlcoholic && form.originalCategorySlug !== "non-alcoholic"));

  const canToggleGateOff =
    !isRegulated &&
    (canOverrideAgeGate ||
      (mode === "edit" &&
        form.originalAgeGate21 === false &&
        (!isNonAlcoholic || form.originalCategorySlug === "non-alcoholic")));

  const eligibleMediaAssets = useMemo(() => {
    if (isTobacco) return [];
    if (!form.age_gate_21) {
      return mediaAssets.filter(
        (asset) => OPEN_MEDIA_SCOPES.has(asset.usage_scope) && !asset.depicts_alcohol_or_tobacco,
      );
    }
    return mediaAssets;
  }, [mediaAssets, isTobacco, form.age_gate_21]);

  function handleCategoryChange(nextCategoryId: string) {
    const nextCat = categories.find((cat) => String(cat.id) === nextCategoryId) ?? null;
    const nextIsRegulated = nextCat?.regulated_category === true;
    const nextIsTobacco = nextCat?.slug === "tobacco";
    const nextIsNa = nextCat?.slug === "non-alcoholic";

    setForm((prev) => {
      let nextGate = prev.age_gate_21;
      if (nextIsRegulated) {
        nextGate = true;
      } else if (nextIsNa && (mode === "create" || prev.originalCategorySlug !== "non-alcoholic")) {
        nextGate = true;
      }

      return {
        ...prev,
        brand_category_id: nextCategoryId,
        age_gate_21: nextGate,
        is_tobacco_corporate_only: nextIsTobacco,
        logo_media_asset_id: nextIsTobacco ? "" : prev.logo_media_asset_id,
        hero_media_asset_id: nextIsTobacco ? "" : prev.hero_media_asset_id,
        summary: nextIsTobacco ? "" : prev.summary,
        tasting_notes: nextIsTobacco ? "" : prev.tasting_notes,
        external_url: nextIsTobacco ? "" : prev.external_url,
      };
    });
  }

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
      onSubmit={onSubmit}
      data-testid={mode === "create" ? "create-brand-form" : `inline-edit-brand-form-${form.id}`}
      className={
        mode === "create"
          ? "rounded-xl border bg-white p-6 space-y-5"
          : "mt-4 rounded-xl border border-neutral-200 bg-neutral-50/90 p-5 space-y-5"
      }
      style={mode === "create" ? { borderColor: "var(--ambros-hairline)" } : undefined}
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h3 className="text-base font-bold text-neutral-950">
          {mode === "create" ? "New Brand Listing" : `Edit Brand: ${form.name || form.slug}`}
        </h3>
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
                {cat.regulated_category ? " (21+ Locked)" : ""}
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

        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Sort Order</span>
          <input
            type="number"
            required
            min={0}
            max={MAX_SORT_ORDER}
            value={form.sort_order}
            onChange={(e) => setForm((prev) => ({ ...prev, sort_order: e.target.value }))}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm tabular-nums text-neutral-950"
          />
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

      {/* 21+ Compliance & Super-Admin Non-Alcoholic Unlock Panel */}
      <div
        data-testid="brand-age-gate-controls"
        className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-sm font-bold text-neutral-950">
            <ShieldCheck className="h-4 w-4 text-[#e22526]" aria-hidden="true" />
            <span>21+ Age Gate Compliance</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${
              form.age_gate_21
                ? "bg-neutral-950 text-white"
                : "bg-emerald-50 text-emerald-800 border border-emerald-200"
            }`}
          >
            {form.age_gate_21 ? "21+ Gated" : "Open Portfolio"}
          </span>
        </div>

        {isRegulated ? (
          <p className="m-0 flex items-center gap-2 text-xs text-neutral-700">
            <Lock className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>
              Unconditionally locked to 21+ for Beer, Wine, Liquor, and Tobacco divisions.
            </span>
          </p>
        ) : (
          <div className="space-y-3">
            <label className="flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={!form.age_gate_21}
                disabled={!canToggleGateOff && form.age_gate_21}
                onChange={(e) => {
                  const wantOpen = e.target.checked;
                  setForm((prev) => ({
                    ...prev,
                    age_gate_21: !wantOpen,
                  }));
                }}
                aria-label="Unlock 21+ gate for open portfolio access"
                className="mt-1 h-4 w-4 rounded border-neutral-300"
              />
              <span className="text-neutral-800">
                <strong className="font-semibold">Allow open access (disable 21+ gate)</strong>
                {isNonAlcoholic ? (
                  <span className="block text-xs text-neutral-600">
                    Non-Alcoholic brands default to 21+ to protect NA beer extensions.{" "}
                    {canOverrideAgeGate
                      ? "As Super Admin, unlocking requires an audit reason logged to the immutable audit trail."
                      : "Only a Super Admin can unlock the 21+ gate."}
                  </span>
                ) : (
                  <span className="block text-xs text-neutral-600">
                    All new brands default to 21+ and require open-corporate media when unlocked.{" "}
                    {canOverrideAgeGate
                      ? "As Super Admin, unlocking requires an audit reason logged to the immutable audit trail."
                      : "Only a Super Admin can unlock the 21+ gate."}
                  </span>
                )}
              </span>
            </label>

            {needsOverrideAuditReason && (
              <label className="block space-y-1.5 text-sm" data-testid="override-reason-field">
                <span className="font-semibold text-neutral-900">
                  Audit Reason for Unlocking 21+ Gate (required, min 10 chars)
                </span>
                <input
                  type="text"
                  required
                  minLength={10}
                  value={form.age_gate_override_reason}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, age_gate_override_reason: e.target.value }))
                  }
                  placeholder="e.g. Confirmed standalone iced tea product with no alcohol brand tie"
                  className="w-full rounded-lg border border-amber-400 bg-amber-50/40 px-3 py-2 text-sm text-neutral-950"
                />
              </label>
            )}
          </div>
        )}
      </div>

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
          <div className="space-y-1.5 text-sm">
            <label className="block space-y-1.5">
              <span className="font-semibold text-neutral-800">Logo Media Asset (optional)</span>
              <select
                aria-label="Logo Media Asset"
                value={form.logo_media_asset_id}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, logo_media_asset_id: e.target.value }))
                }
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              >
                <option value="">No logo attached</option>
                {eligibleMediaAssets.map((asset) => (
                  <option key={asset.id} value={String(asset.id)}>
                    {asset.alt_text} ({asset.usage_scope})
                  </option>
                ))}
              </select>
            </label>
            {form.logo_media_asset_id && (
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, logo_media_asset_id: "" }))}
                className="inline-flex items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Clear logo
              </button>
            )}
          </div>

          <div className="space-y-1.5 text-sm">
            <label className="block space-y-1.5">
              <span className="font-semibold text-neutral-800">Hero Media Asset (optional)</span>
              <select
                aria-label="Hero Media Asset"
                value={form.hero_media_asset_id}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, hero_media_asset_id: e.target.value }))
                }
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950"
              >
                <option value="">No hero image attached</option>
                {eligibleMediaAssets.map((asset) => (
                  <option key={asset.id} value={String(asset.id)}>
                    {asset.alt_text} ({asset.usage_scope})
                  </option>
                ))}
              </select>
            </label>
            {form.hero_media_asset_id && (
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, hero_media_asset_id: "" }))}
                className="inline-flex items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Clear hero
              </button>
            )}
          </div>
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
        <button
          type="submit"
          disabled={saving}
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

  const [brands, setBrands] = useState<AdminBrand[]>([]);
  const [categories, setCategories] = useState<AdminBrandCategory[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [serviceMarkets, setServiceMarkets] = useState<AdminBrandsServiceMarketRef[]>([]);
  const [mediaAssets, setMediaAssets] = useState<AdminMediaAsset[]>([]);
  const [canOverrideAgeGate, setCanOverrideAgeGate] = useState(false);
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [brandsRes, mediaRes] = await Promise.all([
        api.listBrands(),
        api.listMediaAssets().catch(() => ({ media_assets: [] })),
      ]);
      setBrands(brandsRes.brands);
      setCategories(brandsRes.brand_categories);
      setBranches(brandsRes.branches);
      setServiceMarkets(brandsRes.service_markets);
      setCanOverrideAgeGate(brandsRes.can_override_age_gate);
      setGuamDate(brandsRes.guam_date);
      setMediaAssets(mediaRes.media_assets);
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "Unable to load brands portfolio.",
      });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    writeUrlState({ tab: activeTab, category: categoryFilter, q: searchQuery });
  }, [activeTab, categoryFilter, searchQuery]);

  const filteredBrands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return brands.filter((brand) => {
      if (categoryFilter && brand.category_slug !== categoryFilter) return false;
      if (q) {
        const hay = `${brand.name} ${brand.slug} ${brand.supplier_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [brands, categoryFilter, searchQuery]);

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
      age_gate_21: brandForm.age_gate_21,
      is_tobacco_corporate_only: isTobacco,
      logo_media_asset_id:
        isTobacco || !brandForm.logo_media_asset_id
          ? null
          : Number.parseInt(brandForm.logo_media_asset_id, 10),
      hero_media_asset_id:
        isTobacco || !brandForm.hero_media_asset_id
          ? null
          : Number.parseInt(brandForm.hero_media_asset_id, 10),
      new_until: brandForm.new_until.trim() || null,
      territory_slugs: brandForm.territory_slugs,
      service_market_ids: brandForm.service_market_ids,
      external_url: isTobacco ? null : brandForm.external_url.trim() || null,
      featured: brandForm.featured,
      sort_order: Number.parseInt(brandForm.sort_order, 10) || 0,
      active: brandForm.active,
    };

    if (brandForm.age_gate_override_reason.trim()) {
      payload.age_gate_override_reason = brandForm.age_gate_override_reason.trim();
    }

    try {
      if (brandForm.id !== null) {
        const res = await api.updateBrand(brandForm.id, payload);
        setBrands((prev) => prev.map((b) => (b.id === res.brand.id ? res.brand : b)));
        setStatusMessage({ kind: "success", text: `"${res.brand.name}" updated.` });
      } else {
        const res = await api.createBrand(payload);
        setBrands((prev) => [...prev, res.brand]);
        setStatusMessage({ kind: "success", text: `"${res.brand.name}" created.` });
      }
      closeForm();
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Could not save brand.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(brand: AdminBrand) {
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
      {/* Header + Action Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">
            Brand Portfolio &amp; 21+ Compliance
          </h2>
          <p className="text-sm text-neutral-600">
            Manage Ambros Inc.&apos;s 7 divisions, territory availability, Guam New Arrival dates,
            and regulated 21+ / Tobacco rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-neutral-950 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Brand</span>
          </button>
        </div>
      </div>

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
            onClick={() => setActiveTab("brands")}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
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
            onClick={() => setActiveTab("divisions")}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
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
                placeholder="Search brands by name, slug, or supplier…"
                className="w-full rounded-lg border border-neutral-300 bg-white py-2 pl-9 pr-3 text-sm text-neutral-950"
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
                className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold ${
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
                  className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    categoryFilter === cat.slug
                      ? "border-neutral-950 bg-neutral-950 text-white"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                  }`}
                >
                  {cat.name}
                  {cat.regulated_category ? " · 21+" : ""}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Create Brand Form */}
      {creatingBrand && (
        <BrandEditorForm
          mode="create"
          form={brandForm}
          setForm={setBrandForm}
          categories={categories}
          branches={branches}
          serviceMarkets={serviceMarkets}
          mediaAssets={mediaAssets}
          canOverrideAgeGate={canOverrideAgeGate}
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
                <h3 className="text-base font-bold text-neutral-950">{cat.name}</h3>
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                    cat.regulated_category
                      ? "bg-neutral-950 text-white"
                      : "bg-neutral-100 text-neutral-700"
                  }`}
                >
                  {cat.regulated_category ? "Regulated 21+ Locked" : "Non-Regulated"}
                </span>
              </div>
              <p className="text-xs font-mono text-neutral-500">slug: {cat.slug}</p>
              {cat.description && <p className="text-sm text-neutral-700">{cat.description}</p>}
            </div>
          ))}
        </div>
      ) : filteredBrands.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-10 text-center space-y-2">
          <p className="text-base font-semibold text-neutral-950">No brands match this view</p>
          <p className="text-sm text-neutral-600">
            Clear your search/division filter or click &ldquo;Add Brand&rdquo; to create a listing.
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
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-neutral-950">{brand.name}</span>
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                        {brand.category_name}
                      </span>
                      {brand.age_gate_21 ? (
                        <span className="inline-flex items-center gap-1 rounded bg-neutral-950 px-2 py-0.5 text-xs font-semibold text-white">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>21+</span>
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                          Open
                        </span>
                      )}
                      {brand.is_tobacco_corporate_only && (
                        <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800">
                          Corporate Text-Only
                        </span>
                      )}
                      {brand.is_new_arrival && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#e22526] px-2 py-0.5 text-xs font-semibold text-white">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>New until {brand.new_until}</span>
                        </span>
                      )}
                      {!brand.active && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          Hidden
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-mono text-neutral-500">
                      /{brand.slug}
                      {brand.supplier_name ? ` · ${brand.supplier_name}` : ""}
                      {brand.territory_slugs.length > 0
                        ? ` · Territories: ${brand.territory_slugs.join(", ")}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(brand)}
                      aria-label={brand.active ? `Hide ${brand.name}` : `Publish ${brand.name}`}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      {brand.active ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hide</span>
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Publish</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditForm(brand)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>

                    {!isConfirmingDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(brand.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    ) : (
                      <div
                        data-testid={`confirm-delete-brand-${brand.slug}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1"
                      >
                        <span className="text-xs font-semibold text-red-900">Delete?</span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBrand(brand)}
                          className="rounded bg-[#e22526] px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline edit form opens directly below the edited row (UI-07) */}
                {isEditingThis && (
                  <BrandEditorForm
                    mode="edit"
                    form={brandForm}
                    setForm={setBrandForm}
                    categories={categories}
                    branches={branches}
                    serviceMarkets={serviceMarkets}
                    mediaAssets={mediaAssets}
                    canOverrideAgeGate={canOverrideAgeGate}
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
