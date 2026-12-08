import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Beer,
  Candy,
  Coffee,
  Package,
  Search,
  ShieldCheck,
  Sparkles,
  Wine,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_PASSED_EVENT,
  AMBROS_AGE_GATE_CONFIG,
  attachAgeGate,
  readAgeGateCookie,
  type AgeGateConfig,
  type AgeGateState,
} from "@ambros/age-gate";
import {
  REGULATED_DIVISION_SLUGS,
  ensureAgeGateStyles,
  fetchPublicBrandCategories,
  fetchPublicBrands,
  isBrandDivisionSlug,
  type BrandDivisionSlug,
  type PublicBrandCategory,
  type PublicBrandItem,
} from "../lib/brands";
import { OCEANIA_HUB_LINKS } from "../lib/oceania";
import type { PublicSiteSettings } from "../lib/siteSettings";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

const DIVISION_ICONS: Record<BrandDivisionSlug, LucideIcon> = {
  beer: Beer,
  wine: Wine,
  liquor: ShieldCheck,
  "non-alcoholic": Coffee,
  "sweets-snacks": Candy,
  tobacco: ShieldCheck,
  "specialty-other": Package,
};

const TERRITORY_LABELS: Record<string, string> = {
  "guam-hq": "Guam",
  "saipan-marpac": "Saipan",
  "palau-shimbros": "Palau",
  "american-samoa-sopac": "American Samoa",
};

export interface BrandsDirectoryPageProps {
  siteSettings: PublicSiteSettings;
  fixedCategory?: BrandDivisionSlug | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
}

export function BrandsDirectoryPage({
  siteSettings,
  fixedCategory = null,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialCategories,
  initialBrands,
}: BrandsDirectoryPageProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlQuery = searchParams.get("q") ?? "";
  const urlCategoryRaw = (searchParams.get("category") ?? "").trim().toLowerCase();
  const activeCategory: BrandDivisionSlug | "" =
    fixedCategory ?? (isBrandDivisionSlug(urlCategoryRaw) ? urlCategoryRaw : "");
  const activeTerritory = (searchParams.get("territory") ?? "").trim().toLowerCase();
  const onlyNewArrivals = searchParams.get("new") === "1" || searchParams.get("new") === "true";

  const [searchDraft, setSearchDraft] = useState(urlQuery);
  useEffect(() => {
    setSearchDraft(urlQuery);
  }, [urlQuery]);

  const gateConfig = useMemo<AgeGateConfig>(
    () => ({
      ...AMBROS_AGE_GATE_CONFIG,
      copyVersion: siteSettings.age_gate_copy_version,
      isPreview: IS_PREVIEW,
      subtitle: "You must be 21 or older to view regulated alcohol brands.",
      lockoutLinks: [{ label: "Browse Open Portfolio", href: "/brands?category=non-alcoholic" }],
    }),
    [siteSettings.age_gate_copy_version],
  );

  const [ageGateState, setAgeGateState] = useState<AgeGateState>(() =>
    typeof document !== "undefined"
      ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
      : "pending",
  );
  const [pendingGateBrandSlug, setPendingGateBrandSlug] = useState<string | null>(null);
  const activeGateControllerRef = useRef<ReturnType<typeof attachAgeGate> | null>(null);

  const [categories, setCategories] = useState<PublicBrandCategory[]>(initialCategories ?? []);
  const [categoriesLoading, setCategoriesLoading] = useState(
    !initialCategories && !skipRemoteFetch,
  );
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [categoriesAttempt, setCategoriesAttempt] = useState(0);

  const [brands, setBrands] = useState<PublicBrandItem[]>(initialBrands ?? []);
  const [brandsLoading, setBrandsLoading] = useState(!initialBrands && !skipRemoteFetch);
  const [brandsError, setBrandsError] = useState<string | null>(null);
  const [brandsAttempt, setBrandsAttempt] = useState(0);

  // If user landed directly on a regulated division page (/brands/beer, /brands/wine, /brands/liquor),
  // gate the division view behind #age-gate + inert until verified.
  const isRegulatedDivisionRoute =
    fixedCategory !== null && REGULATED_DIVISION_SLUGS.has(fixedCategory);
  const needsDivisionGate = isRegulatedDivisionRoute && ageGateState !== "ok";
  const isModalGateActive = needsDivisionGate || pendingGateBrandSlug !== null;

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const appRootId = gateConfig.appRootId ?? "app";
    const clearGateDom = () => {
      const existingGate = document.getElementById("age-gate");
      if (existingGate) existingGate.remove();
      const appRoot = document.getElementById(appRootId);
      if (appRoot) appRoot.removeAttribute("inert");
    };

    const cookieState = readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document);
    if (cookieState !== ageGateState) {
      setAgeGateState(cookieState);
    }

    if (!isModalGateActive || cookieState === "ok") {
      if (cookieState === "ok" && pendingGateBrandSlug) {
        const targetSlug = pendingGateBrandSlug;
        setPendingGateBrandSlug(null);
        clearGateDom();
        navigate(`/brands/${targetSlug}`);
        return;
      }
      clearGateDom();
      return;
    }

    ensureAgeGateStyles();
    const controller = attachAgeGate(gateConfig);
    activeGateControllerRef.current = controller;
    controller.open();

    const onPassed = () => {
      setAgeGateState("ok");
      clearGateDom();
      if (pendingGateBrandSlug) {
        const targetSlug = pendingGateBrandSlug;
        setPendingGateBrandSlug(null);
        navigate(`/brands/${targetSlug}`);
      }
    };

    const onLocked = () => {
      setAgeGateState("restricted");
      setPendingGateBrandSlug(null);
    };

    window.addEventListener(AGE_GATE_PASSED_EVENT, onPassed);
    window.addEventListener(AGE_GATE_LOCKED_EVENT, onLocked);

    return () => {
      window.removeEventListener(AGE_GATE_PASSED_EVENT, onPassed);
      window.removeEventListener(AGE_GATE_LOCKED_EVENT, onLocked);
      controller.destroy();
      activeGateControllerRef.current = null;
      clearGateDom();
    };
  }, [isModalGateActive, ageGateState, gateConfig, pendingGateBrandSlug, navigate]);

  // Load 7 divisions from API (zero hardcoded fallback arrays)
  useEffect(() => {
    if (initialCategories) {
      setCategories(initialCategories);
      setCategoriesLoading(false);
      setCategoriesError(null);
      return;
    }
    if (skipRemoteFetch) {
      setCategoriesLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setCategoriesLoading(true);
    setCategoriesError(null);

    void fetchPublicBrandCategories(apiBaseUrl, controller.signal).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setCategories(result.categories);
      } else {
        setCategoriesError(result.message);
      }
      setCategoriesLoading(false);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialCategories, categoriesAttempt]);

  // Load brands matching active URL filters (zero hardcoded fallback arrays)
  useEffect(() => {
    if (initialBrands) {
      setBrands(initialBrands);
      setBrandsLoading(false);
      setBrandsError(null);
      return;
    }
    if (skipRemoteFetch) {
      setBrandsLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setBrandsLoading(true);
    setBrandsError(null);

    void fetchPublicBrands(
      {
        category: activeCategory || undefined,
        q: urlQuery.trim() || undefined,
        territory: activeTerritory || undefined,
        newArrivals: onlyNewArrivals,
      },
      apiBaseUrl,
      controller.signal,
    ).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setBrands(result.brands);
      } else {
        setBrandsError(result.message);
      }
      setBrandsLoading(false);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    activeCategory,
    urlQuery,
    activeTerritory,
    onlyNewArrivals,
    apiBaseUrl,
    skipRemoteFetch,
    initialBrands,
    brandsAttempt,
  ]);

  function updateFilters(patch: {
    q?: string;
    category?: string;
    territory?: string;
    newArrivals?: boolean;
  }) {
    const next = new URLSearchParams(searchParams);

    if (patch.q !== undefined) {
      const trimmed = patch.q.trim();
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
    }

    if (patch.category !== undefined) {
      if (patch.category === "tobacco") {
        navigate("/brands/tobacco");
        return;
      }
      if (fixedCategory) {
        const destParams = new URLSearchParams(next);
        destParams.delete("category");
        if (patch.category) destParams.set("category", patch.category);
        const qs = destParams.toString();
        navigate(`/brands${qs ? `?${qs}` : ""}`);
        return;
      }
      if (patch.category) next.set("category", patch.category);
      else next.delete("category");
    }

    if (patch.territory !== undefined) {
      if (patch.territory) next.set("territory", patch.territory);
      else next.delete("territory");
    }

    if (patch.newArrivals !== undefined) {
      if (patch.newArrivals) next.set("new", "1");
      else next.delete("new");
    }

    setSearchParams(next, { replace: true });
  }

  function clearAllFilters() {
    setSearchDraft("");
    if (fixedCategory) {
      navigate("/brands");
    } else {
      setSearchParams({}, { replace: true });
    }
  }

  function handleGatedBrandTap(brand: PublicBrandItem) {
    const cookieState =
      typeof document !== "undefined"
        ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
        : ageGateState;
    if (cookieState === "ok") {
      setAgeGateState("ok");
      navigate(`/brands/${brand.slug}`);
      return;
    }
    setPendingGateBrandSlug(brand.slug);
  }

  // Defense-in-depth client filter (also handles initialBrands in unit tests cleanly):
  // NEVER show tobacco in open search/directory; apply local filtering when initialBrands provided.
  const displayedBrands = useMemo(() => {
    const normalizedQuery = urlQuery.trim().toLowerCase();
    return brands.filter((brand) => {
      if (brand.is_tobacco_corporate_only || brand.category_slug === "tobacco") {
        return false;
      }
      if (activeCategory && brand.category_slug !== activeCategory) {
        return false;
      }
      if (activeTerritory && !brand.territory_slugs.includes(activeTerritory)) {
        return false;
      }
      if (onlyNewArrivals && !brand.is_new_arrival) {
        return false;
      }
      if (normalizedQuery) {
        const haystacks = [
          brand.name,
          brand.supplier_name ?? "",
          brand.brand_family_id ?? "",
          !brand.age_gate_21 ? (brand.summary ?? "") : "",
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(normalizedQuery))) {
          return false;
        }
      }
      return true;
    });
  }, [brands, urlQuery, activeCategory, activeTerritory, onlyNewArrivals]);

  const activeCategoryMeta = categories.find((cat) => cat.slug === activeCategory) ?? null;
  const hasAnyFilter =
    Boolean(urlQuery.trim()) ||
    Boolean(activeCategory) ||
    Boolean(activeTerritory) ||
    onlyNewArrivals;

  if (needsDivisionGate) {
    return (
      <section
        data-testid="division-gated-placeholder"
        aria-label="Age verification required"
        className="ambros-wrap py-20 text-center"
      >
        <p className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
          {siteSettings.responsible_drinking_notice}
        </p>
        <p className="mt-3 mb-0 text-[16px] text-[#5f5c57]">
          Verify your date of birth to browse this 21+ division.
        </p>
      </section>
    );
  }

  return (
    <div className="bg-white" data-testid="brands-directory-page">
      {/* Direction B Matte-Black Header Band */}
      <section
        aria-labelledby="brands-page-heading"
        className="bg-[#121212] py-12 text-white sm:py-16"
      >
        <div className="ambros-wrap space-y-5">
          <p
            className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            {activeCategoryMeta
              ? `Division · ${activeCategoryMeta.name}`
              : "Our Portfolio · 7 Divisions · Across Oceania"}
          </p>
          <h1
            id="brands-page-heading"
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.8rem)] font-bold uppercase leading-[0.92] text-white"
          >
            {activeCategoryMeta ? activeCategoryMeta.name : "Brand Portfolio"}
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="m-0 max-w-[62ch] text-[16.5px] leading-[1.6] text-[#d8d5cf]">
            {activeCategoryMeta?.description ||
              "Search wholesale brands by division, island territory, or new arrivals. Regulated alcohol listings remain text-only until 21+ age verification is completed."}
          </p>

          {/* Search input — never pops age gate while typing */}
          <div className="max-w-xl pt-1">
            <label htmlFor="brands-search-input" className="sr-only">
              Search brands by name or supplier
            </label>
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-3.5 h-5 w-5 text-[#5f5c57]"
                aria-hidden="true"
              />
              <input
                id="brands-search-input"
                type="search"
                value={searchDraft}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setSearchDraft(nextValue);
                  updateFilters({ q: nextValue });
                }}
                placeholder="Search brands by name or partner…"
                className="h-12 w-full rounded-[2px] border border-white/20 bg-white pl-11 pr-11 text-[16px] text-[#121212] placeholder:text-[#5f5c57] focus:border-[#e22526] focus:outline-none"
              />
              {searchDraft.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchDraft("");
                    updateFilters({ q: "" });
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 inline-flex h-8 w-8 items-center justify-center rounded-[2px] text-[#5f5c57] hover:bg-[#f6f5f2] hover:text-[#121212]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Filter Bar — Strictly Single Horizontal Scroll Rows (UI-01) */}
      <div className="border-b bg-white" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="ambros-wrap space-y-3 py-4">
          {/* Category Chips Row */}
          <div
            role="group"
            aria-label="Filter by division"
            data-scroll-row
            className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              aria-pressed={activeCategory === ""}
              onClick={() => updateFilters({ category: "" })}
              className={`ambros-display ambros-press shrink-0 whitespace-nowrap rounded-[2px] border px-3.5 py-2 text-[13.5px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                activeCategory === ""
                  ? "border-[#121212] bg-[#121212] text-white"
                  : "border-[#121212]/20 bg-[#f6f5f2] text-[#121212] hover:border-[#121212]"
              }`}
            >
              All Divisions
            </button>
            {categories.map((cat) => {
              const selected = activeCategory === cat.slug;
              return (
                <button
                  key={cat.slug}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => updateFilters({ category: cat.slug })}
                  className={`ambros-display ambros-press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] border px-3.5 py-2 text-[13.5px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    selected
                      ? "border-[#121212] bg-[#121212] text-white"
                      : "border-[#121212]/20 bg-[#f6f5f2] text-[#121212] hover:border-[#121212]"
                  }`}
                >
                  <span>{cat.name}</span>
                  {cat.regulated_category && (
                    <span
                      className={`rounded-[2px] px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                        selected ? "bg-[#e22526] text-white" : "bg-[#121212] text-white"
                      }`}
                    >
                      21+
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Territory Chips + New Arrivals Toggle Row */}
          <div
            role="group"
            aria-label="Filter by island territory and new arrivals"
            data-scroll-row
            className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              aria-pressed={onlyNewArrivals}
              onClick={() => updateFilters({ newArrivals: !onlyNewArrivals })}
              className={`ambros-display ambros-press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] border px-3.5 py-2 text-[13px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                onlyNewArrivals
                  ? "border-[#e22526] bg-[#e22526] text-white"
                  : "border-[#121212]/20 bg-white text-[#121212] hover:border-[#121212]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Arrivals</span>
            </button>

            <span className="h-5 w-px shrink-0 bg-[#e4e2dd]" aria-hidden="true" />

            <button
              type="button"
              aria-pressed={activeTerritory === ""}
              onClick={() => updateFilters({ territory: "" })}
              className={`ambros-display ambros-press shrink-0 whitespace-nowrap rounded-[2px] border px-3 py-2 text-[13px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                activeTerritory === ""
                  ? "border-[#121212] bg-[#121212] text-white"
                  : "border-[#121212]/20 bg-white text-[#121212] hover:border-[#121212]"
              }`}
            >
              All Islands
            </button>
            {OCEANIA_HUB_LINKS.map((hub) => {
              const selected = activeTerritory === hub.slug;
              return (
                <button
                  key={hub.slug}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => updateFilters({ territory: hub.slug })}
                  className={`ambros-display ambros-press shrink-0 whitespace-nowrap rounded-[2px] border px-3 py-2 text-[13px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    selected
                      ? "border-[#121212] bg-[#121212] text-white"
                      : "border-[#121212]/20 bg-white text-[#121212] hover:border-[#121212]"
                  }`}
                >
                  {hub.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="ambros-wrap py-10 sm:py-14 space-y-12">
        {/* 7-Division Overview Grid (shown on top-level /brands when no search query active) */}
        {!fixedCategory && !urlQuery.trim() && (
          <section aria-labelledby="divisions-heading" className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="divisions-heading"
                className="ambros-display m-0 text-[clamp(1.5rem,3vw,2.2rem)] font-bold uppercase leading-none text-[#121212]"
              >
                Seven Portfolio Divisions
              </h2>
              <span className="text-[14px] text-[#5f5c57]">
                Regulated divisions carry a 21+ badge
              </span>
            </div>

            {categoriesLoading ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="categories-loading"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
              >
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-28 animate-pulse rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2]"
                  />
                ))}
              </div>
            ) : categoriesError ? (
              <div
                role="alert"
                data-testid="categories-error"
                className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-5"
              >
                <p className="m-0 font-semibold text-[#121212]">{categoriesError}</p>
                <button
                  type="button"
                  onClick={() => setCategoriesAttempt((c) => c + 1)}
                  className="ambros-btn ambros-btn--line"
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {categories.map((cat) => {
                  const Icon = DIVISION_ICONS[cat.slug] ?? Package;
                  const targetHref =
                    cat.slug === "tobacco" ? "/brands/tobacco" : `/brands/${cat.slug}`;
                  return (
                    <Link
                      key={cat.slug}
                      to={targetHref}
                      data-testid={`division-tile-${cat.slug}`}
                      className="flex flex-col justify-between rounded-[2px] border border-[#121212]/15 bg-[#f6f5f2] p-5 text-[#121212] no-underline transition-colors hover:border-[#121212]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Icon className="h-5 w-5 shrink-0 text-[#121212]" aria-hidden="true" />
                        {cat.regulated_category && (
                          <span className="ambros-display rounded-[2px] bg-[#121212] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-white">
                            21+
                          </span>
                        )}
                      </div>
                      <div className="mt-4 space-y-1">
                        <p className="ambros-display m-0 text-[18px] font-bold uppercase leading-tight text-[#121212]">
                          {cat.name}
                        </p>
                        <p className="m-0 text-[13.5px] tabular-nums text-[#5f5c57]">
                          {cat.brand_count} {cat.brand_count === 1 ? "listing" : "listings"}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Brand Results Section */}
        <section aria-labelledby="brands-results-heading" className="space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2
              id="brands-results-heading"
              className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-[#121212]"
            >
              {urlQuery.trim()
                ? `Search Results for "${urlQuery.trim()}"`
                : onlyNewArrivals
                  ? "New Arrivals"
                  : activeCategoryMeta
                    ? activeCategoryMeta.name
                    : "Portfolio Directory"}
            </h2>
            <span className="text-[14px] tabular-nums text-[#5f5c57]">
              {brandsLoading
                ? "Loading…"
                : `${displayedBrands.length} ${displayedBrands.length === 1 ? "brand" : "brands"}`}
            </span>
          </div>

          {brandsLoading ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="brands-loading-skeleton"
              className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
            >
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-3"
                >
                  <div className="h-4 w-24 animate-pulse bg-[#e4e2dd]" />
                  <div className="h-6 w-2/3 animate-pulse bg-[#e4e2dd]" />
                  <div className="h-12 w-full animate-pulse bg-white" />
                </div>
              ))}
            </div>
          ) : brandsError ? (
            <div
              role="alert"
              data-testid="brands-error-state"
              className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-6"
            >
              <p className="m-0 font-semibold text-[#121212]">{brandsError}</p>
              <button
                type="button"
                onClick={() => setBrandsAttempt((c) => c + 1)}
                className="ambros-btn ambros-btn--red"
              >
                Retry
              </button>
            </div>
          ) : displayedBrands.length === 0 ? (
            <div
              data-testid="brands-empty-state"
              className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-10 text-center space-y-3"
            >
              <p className="ambros-display m-0 text-[22px] font-bold uppercase text-[#121212]">
                {onlyNewArrivals
                  ? "No new arrivals featured right now"
                  : urlQuery.trim()
                    ? "No matching brands found"
                    : "No brands listed for this filter"}
              </p>
              <p className="m-0 text-[15.5px] text-[#5f5c57]">
                {onlyNewArrivals
                  ? "Check back soon for new launches, or browse our full Oceania portfolio."
                  : "Try a different search term or clear your active division and island filters."}
              </p>
              {hasAnyFilter && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="ambros-btn ambros-btn--red"
                  >
                    {onlyNewArrivals ? "Show All Brands" : "Clear Filters"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {displayedBrands.map((brand) => {
                const isGatedUnverified = brand.age_gate_21 && ageGateState !== "ok";

                if (isGatedUnverified) {
                  // Q5 invariant: text-only "21+ — Verify age to view" row with ZERO <img> tags.
                  // Opens #age-gate in place ONLY on explicit tap/click.
                  return (
                    <article
                      key={brand.slug}
                      data-testid={`brand-card-gated-${brand.slug}`}
                      className="flex flex-col justify-between rounded-[2px] border border-[#121212]/20 bg-[#f6f5f2] p-5 space-y-4"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="ambros-display text-[12px] font-semibold uppercase tracking-[0.12em] text-[#5f5c57]">
                            {brand.category_name}
                          </span>
                          <span className="ambros-display inline-flex items-center gap-1 rounded-[2px] bg-[#121212] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-white">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            <span>21+</span>
                          </span>
                        </div>

                        <h3 className="ambros-display m-0 text-[1.45rem] font-bold uppercase leading-tight text-[#121212]">
                          {brand.name}
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {brand.is_new_arrival && (
                            <span className="ambros-display rounded-[2px] bg-[#e22526] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-white">
                              New Arrival
                            </span>
                          )}
                          {brand.territory_slugs.map((t) => (
                            <span
                              key={t}
                              className="rounded-[2px] border border-[#e4e2dd] bg-white px-2 py-0.5 text-[12px] text-[#45433f]"
                            >
                              {TERRITORY_LABELS[t] ?? t}
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleGatedBrandTap(brand)}
                        className="ambros-btn ambros-btn--line w-full justify-between text-[13.5px]"
                      >
                        <span>21+ — Verify age to view</span>
                        <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button>
                    </article>
                  );
                }

                // Open brand card (or already age-verified brand card)
                return (
                  <article
                    key={brand.slug}
                    data-testid={`brand-card-${brand.slug}`}
                    className="flex flex-col justify-between overflow-hidden rounded-[2px] border border-[#121212]/15 bg-white"
                  >
                    {!brand.age_gate_21 && brand.logo_media?.url && (
                      <div className="flex h-36 items-center justify-center border-b border-[#e4e2dd] bg-[#f6f5f2] p-4">
                        <img
                          src={brand.logo_media.url}
                          alt={brand.logo_media.alt_text}
                          className="max-h-24 w-auto object-contain"
                          loading="lazy"
                        />
                      </div>
                    )}

                    <div className="flex flex-1 flex-col gap-3 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="ambros-display text-[12px] font-semibold uppercase tracking-[0.12em] text-[#5f5c57]">
                          {brand.category_name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {brand.is_new_arrival && (
                            <span className="ambros-display rounded-[2px] bg-[#e22526] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-white">
                              New Arrival
                            </span>
                          )}
                          {brand.age_gate_21 && (
                            <span className="ambros-display rounded-[2px] bg-[#121212] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-white">
                              21+
                            </span>
                          )}
                        </div>
                      </div>

                      <h3 className="ambros-display m-0 text-[1.45rem] font-bold uppercase leading-tight text-[#121212]">
                        {brand.name}
                      </h3>

                      {brand.summary && (
                        <p className="m-0 text-[14.5px] leading-[1.55] text-[#5f5c57]">
                          {brand.summary}
                        </p>
                      )}

                      {brand.territory_slugs.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {brand.territory_slugs.map((t) => (
                            <span
                              key={t}
                              className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] px-2 py-0.5 text-[12px] text-[#45433f]"
                            >
                              {TERRITORY_LABELS[t] ?? t}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="mt-auto pt-2">
                        <Link
                          to={`/brands/${brand.slug}`}
                          className="ambros-btn ambros-btn--line w-full justify-between text-[13.5px]"
                        >
                          <span>View Brand Details</span>
                          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
