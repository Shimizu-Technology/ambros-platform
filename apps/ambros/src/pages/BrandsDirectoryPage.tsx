import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Search, Sparkles, X } from "lucide-react";
import {
  REGULATED_DIVISION_SLUGS,
  fetchPublicBrandCategories,
  fetchPublicBrands,
  isBrandDivisionSlug,
  isPlaceholderBrandSummary,
  type BrandDivisionSlug,
  type PublicBrandCategory,
  type PublicBrandItem,
} from "../lib/brands";
import { OCEANIA_HUB_LINKS, fetchPublicBranches, type PublicServiceMarket } from "../lib/oceania";
import type { PublicSiteSettings } from "../lib/siteSettings";
import { useAgeGate } from "../lib/useAgeGate";
import { useContactDesks, type PublicContactDesk } from "../lib/contactDesks";
import { DeskDirectoryNotice, DivisionDesks } from "../components/ContactDeskDirectory";
import { ChipRow } from "../components/ChipRow";
import { usePageTitle } from "../lib/pageTitle";
import { DIVISION_LOCKOUT_LINKS as DIRECTORY_LOCKOUT_LINKS } from "../lib/ageGateLinks";

const TERRITORY_LABELS: Record<string, string> = {
  "guam-hq": "Guam",
  "saipan-marpac": "Saipan",
  "palau-shimbros": "Palau",
  "american-samoa-sopac": "American Samoa",
};

/**
 * Card badges as one line of plain middle-dot text ("21+ · New arrival"). It never wraps:
 * on a very narrow card the line ends in an ellipsis instead.
 */
function CardBadges({ ageGated, isNew }: { ageGated: boolean; isNew: boolean }) {
  if (!ageGated && !isNew) return null;
  return (
    <span className="card-badges" data-testid="brand-card-badges">
      {ageGated ? <span className="card-badge-21">21+</span> : null}
      {ageGated && isNew ? <span aria-hidden="true"> · </span> : null}
      {isNew ? <span className="card-badge-new">New arrival</span> : null}
    </span>
  );
}

export interface BrandsDirectoryPageProps {
  siteSettings: PublicSiteSettings;
  fixedCategory?: BrandDivisionSlug | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
  initialContactDesks?: PublicContactDesk[];
}

export function BrandsDirectoryPage({
  siteSettings,
  fixedCategory = null,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialCategories,
  initialBrands,
  initialContactDesks,
}: BrandsDirectoryPageProps) {
  const navigate = useNavigate();
  // Text-only desks per division (spec §2 item 11a); never gated, never imagery.
  // The island-row control the visitor just used, so its ChipRow scrolls to that control
  // (several toggles in the row can be pressed at once).
  const [changedChip, setChangedChip] = useState<string | null>(null);
  const deskState = useContactDesks({
    apiBaseUrl,
    skipRemoteFetch,
    initialDesks: initialContactDesks,
  });
  const [searchParams, setSearchParams] = useSearchParams();

  const urlQuery = searchParams.get("q") ?? "";
  const urlCategoryRaw = (searchParams.get("category") ?? "").trim().toLowerCase();
  const activeCategory: BrandDivisionSlug | "" =
    fixedCategory ?? (isBrandDivisionSlug(urlCategoryRaw) ? urlCategoryRaw : "");
  const activeTerritory = (searchParams.get("territory") ?? "").trim().toLowerCase();
  const onlyNewArrivals = searchParams.get("new") === "1" || searchParams.get("new") === "true";
  const rawMarket = (searchParams.get("market") ?? "").trim();
  const activeMarketId = /^\d+$/.test(rawMarket) ? Number(rawMarket) : null;

  // FSM and Marshall Islands export markets (served from Guam) come from the branches API.
  const [serviceMarkets, setServiceMarkets] = useState<PublicServiceMarket[]>([]);
  useEffect(() => {
    if (skipRemoteFetch) return;
    const controller = new AbortController();
    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (result.status !== "ok") return;
      const markets = result.branches.flatMap((branch) => branch.service_markets ?? []);
      setServiceMarkets(markets.sort((x, y) => x.sort_order - y.sort_order));
    });
    return () => controller.abort();
  }, [apiBaseUrl, skipRemoteFetch]);

  const [searchDraft, setSearchDraft] = useState(urlQuery);
  useEffect(() => {
    setSearchDraft(urlQuery);
  }, [urlQuery]);

  const [pendingGateBrandSlug, setPendingGateBrandSlug] = useState<string | null>(null);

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
  const { ageGateState, readCurrentCookieState } = useAgeGate({
    active: isRegulatedDivisionRoute || pendingGateBrandSlug !== null,
    copyVersion: siteSettings.age_gate_copy_version,
    subtitle: "You must be 21 or older to view regulated alcohol brands.",
    lockoutLinks: DIRECTORY_LOCKOUT_LINKS,
    onPassed: () => {
      if (pendingGateBrandSlug) {
        const targetSlug = pendingGateBrandSlug;
        setPendingGateBrandSlug(null);
        navigate(`/brands/${targetSlug}`);
      }
    },
    onLocked: () => {
      setPendingGateBrandSlug(null);
    },
  });
  const needsDivisionGate = isRegulatedDivisionRoute && ageGateState !== "ok";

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
        serviceMarketId: activeMarketId ?? undefined,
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
    activeMarketId,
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
    market?: string;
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

    if (patch.market !== undefined) {
      if (patch.market) next.set("market", patch.market);
      else next.delete("market");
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
    if (!brand.slug) return;
    if (readCurrentCookieState() === "ok") {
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
      if (activeMarketId !== null && !brand.service_market_ids.includes(activeMarketId)) {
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
  }, [brands, urlQuery, activeCategory, activeTerritory, activeMarketId, onlyNewArrivals]);

  const activeCategoryMeta = categories.find((cat) => cat.slug === activeCategory) ?? null;
  const fixedCategoryMeta = fixedCategory
    ? (categories.find((cat) => cat.slug === fixedCategory) ?? null)
    : null;
  usePageTitle(
    fixedCategory ? (fixedCategoryMeta?.name ?? "Brands") : (activeCategoryMeta?.name ?? "Brands"),
  );
  const hasAnyFilter =
    Boolean(urlQuery.trim()) ||
    Boolean(activeCategory) ||
    Boolean(activeTerritory) ||
    activeMarketId !== null ||
    onlyNewArrivals;

  if (needsDivisionGate) {
    return (
      <section
        data-testid="division-gated-placeholder"
        aria-label="Age verification required"
        className="wrap py-20 text-center"
      >
        <p className="kicker">{siteSettings.responsible_drinking_notice}</p>
        <p className="mt-3 mb-0 text-[17px] text-ink-2">
          Verify your date of birth to browse this 21+ division.
        </p>
        {/* No desk links here: the gate makes #app inert, so they could not be used. The
            gate's own links (and the open adult-division doors) lead to the desk directory. */}
      </section>
    );
  }

  const isBrowseAll = !hasAnyFilter && !fixedCategory;
  const openCategories = categories.filter((cat) => !cat.regulated_category);
  const regulatedCategories = categories.filter((cat) => cat.regulated_category);
  const regulatedBrandTotal = regulatedCategories.reduce((sum, cat) => sum + cat.brand_count, 0);
  // Unfiltered browsing with nothing to show falls through to the empty state below.
  const hasBrowseContent =
    regulatedCategories.length > 0 ||
    openCategories.some((cat) => displayedBrands.some((b) => b.category_slug === cat.slug));

  const renderBrandCard = (brand: PublicBrandItem) => {
    const isGatedUnverified = brand.age_gate_21 && ageGateState !== "ok";

    if (isGatedUnverified) {
      // Q5 invariant: text-only "21+ — Verify age to view" row with ZERO <img> tags.
      // Opens #age-gate in place ONLY on explicit tap/click.
      return (
        <li key={brand.slug ?? brand.id}>
          <article
            data-testid={`brand-card-gated-${brand.slug ?? brand.id}`}
            className="card gated-card h-full"
          >
            <div className="grid gap-2">
              <CardBadges ageGated isNew={brand.is_new_arrival} />
              <h3 className="h3">{brand.name}</h3>
              <p className="label m-0">{brand.category_name}</p>
              {brand.territory_slugs.length > 0 && (
                <p className="logo-territories m-0">
                  {brand.territory_slugs.map((t) => TERRITORY_LABELS[t] ?? t).join(" · ")}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleGatedBrandTap(brand)}
              className="btn btn-secondary w-full justify-between text-[15px]"
            >
              <span>21+ — Verify age to view</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </article>
        </li>
      );
    }

    const logoUrl = !brand.age_gate_21 ? (brand.logo_media?.url ?? null) : null;
    const body = (
      <>
        <span className="logo-img">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={brand.logo_media?.alt_text ?? `${brand.name} logo`}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span className="logo-wordmark">{brand.name}</span>
          )}
        </span>
        <span className="logo-name">
          <span>{brand.name}</span>
          {brand.summary && !isPlaceholderBrandSummary(brand.summary) ? (
            <span className="line-clamp-2 text-[13.5px] font-normal text-ink-2">
              {brand.summary}
            </span>
          ) : null}
          {(brand.is_new_arrival || brand.age_gate_21) && (
            <CardBadges ageGated={brand.age_gate_21} isNew={brand.is_new_arrival} />
          )}
        </span>
      </>
    );

    return (
      <li key={brand.slug ?? brand.id}>
        <article data-testid={`brand-card-${brand.slug ?? brand.id}`} className="h-full">
          {brand.slug ? (
            <Link to={`/brands/${brand.slug}`} className="card logo h-full">
              {body}
            </Link>
          ) : (
            <div className="card logo h-full">{body}</div>
          )}
        </article>
      </li>
    );
  };

  const resultsHeading = urlQuery.trim()
    ? `Results for “${urlQuery.trim()}”`
    : onlyNewArrivals
      ? "New arrivals"
      : activeCategoryMeta
        ? activeCategoryMeta.name
        : "All brands";

  return (
    <div data-testid="brands-directory-page">
      {/* The intro only changes with the page itself (/brands/<division>), never with a chip
          tap, so the chip row below never moves when a visitor picks a division (UI-07). The
          picked division's name and note show under the chips instead. */}
      <div className="wrap page-intro">
        <p className="kicker">
          {fixedCategoryMeta ? `Our brands · ${fixedCategoryMeta.name}` : "Our brands"}
        </p>
        <h1 id="brands-page-heading" className="h1 h1--page">
          {fixedCategoryMeta ? fixedCategoryMeta.name : "Brand portfolio"}
        </h1>
        <p className="lede">
          {fixedCategoryMeta?.description ||
            "97 brands across seven divisions: the household names Ambros carries for Guam and the islands. Beer, wine, liquor and tobacco brands stay text-only until you confirm you are 21 or over."}
        </p>
      </div>

      <div className="b-tools">
        <div className="wrap">
          <div className="b-search" role="search">
            <Search aria-hidden="true" />
            <label htmlFor="brands-search-input" className="sr-only">
              Search brands by name or supplier
            </label>
            <input
              id="brands-search-input"
              type="search"
              value={searchDraft}
              autoComplete="off"
              enterKeyHint="search"
              onChange={(event) => {
                const nextValue = event.target.value;
                setSearchDraft(nextValue);
                updateFilters({ q: nextValue });
              }}
              placeholder="Search brands, like Huggies or Fiji"
            />
            {searchDraft.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearchDraft("");
                  updateFilters({ q: "" });
                }}
                aria-label="Clear search"
                className="absolute top-1/2 right-0.5 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-ink-2"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <ChipRow
            label="Filter by division"
            className="tabs-chips"
            activeKey={activeCategory}
            testId="brands-division-filters"
          >
            <button
              type="button"
              className="tab"
              aria-pressed={activeCategory === ""}
              onClick={() => updateFilters({ category: "" })}
            >
              All divisions
            </button>
            {categories.map((cat) => (
              <button
                key={cat.slug}
                type="button"
                className="tab"
                aria-pressed={activeCategory === cat.slug}
                onClick={() => updateFilters({ category: cat.slug })}
              >
                <span>{cat.name}</span>
                {cat.regulated_category ? (
                  <span className="tag21">21+</span>
                ) : (
                  <span className="n">{cat.brand_count}</span>
                )}
              </button>
            ))}
          </ChipRow>

          <ChipRow
            label="Filter by island territory and new arrivals"
            className="tabs-chips"
            activeKey={`${activeTerritory}|${activeMarketId ?? ""}|${onlyNewArrivals}|${changedChip ?? ""}`}
            testId="brands-island-filters"
          >
            <button
              type="button"
              className="tab tab--sm"
              aria-pressed={onlyNewArrivals}
              data-chip-active={changedChip === "new" ? "true" : undefined}
              onClick={() => {
                setChangedChip("new");
                updateFilters({ newArrivals: !onlyNewArrivals });
              }}
            >
              <Sparkles className="h-3.5 w-3.5 text-red-ink" aria-hidden="true" />
              <span>New arrivals</span>
            </button>
            <span className="tab-sep" aria-hidden="true" />
            <button
              type="button"
              className="tab tab--sm"
              aria-pressed={activeTerritory === "" && activeMarketId === null}
              data-chip-active={changedChip === "all" ? "true" : undefined}
              onClick={() => {
                setChangedChip("all");
                updateFilters({ territory: "", market: "" });
              }}
            >
              All islands
            </button>
            {OCEANIA_HUB_LINKS.map((hub) => (
              <button
                key={hub.slug}
                type="button"
                className="tab tab--sm"
                aria-pressed={activeTerritory === hub.slug}
                data-chip-active={changedChip === hub.slug ? "true" : undefined}
                onClick={() => {
                  setChangedChip(hub.slug);
                  updateFilters({ territory: hub.slug });
                }}
              >
                {hub.label}
              </button>
            ))}
            {serviceMarkets.length > 0 ? <span className="tab-sep" aria-hidden="true" /> : null}
            {serviceMarkets.map((market) => (
              <button
                key={market.id}
                type="button"
                className="tab tab--sm"
                aria-pressed={activeMarketId === market.id}
                data-chip-active={changedChip === `market-${market.id}` ? "true" : undefined}
                onClick={() => {
                  setChangedChip(`market-${market.id}`);
                  updateFilters({
                    market: activeMarketId === market.id ? "" : String(market.id),
                  });
                }}
              >
                {market.name}
              </button>
            ))}
          </ChipRow>
        </div>
      </div>

      <div className="wrap grid gap-16 pt-10 pb-[var(--space)]">
        <DeskDirectoryNotice state={deskState} onRetry={deskState.retry} />
        {brandsLoading || categoriesLoading ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="brands-loading-skeleton"
            className="logos"
          >
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className="card logo">
                <span className="logo-img">
                  <span className="h-10 w-2/3 animate-pulse rounded bg-paper-2" />
                </span>
                <span className="logo-name">
                  <span className="h-4 w-1/2 animate-pulse rounded bg-paper-2" />
                </span>
              </div>
            ))}
          </div>
        ) : brandsError || categoriesError ? (
          <div
            role="alert"
            data-testid={brandsError ? "brands-error-state" : "categories-error"}
            className="card flex flex-wrap items-center justify-between gap-4 p-6"
          >
            <p className="m-0 font-semibold text-ink">{brandsError ?? categoriesError}</p>
            <button
              type="button"
              onClick={() => {
                if (brandsError) setBrandsAttempt((c) => c + 1);
                if (categoriesError) setCategoriesAttempt((c) => c + 1);
              }}
              className="btn btn-primary"
            >
              Retry
            </button>
          </div>
        ) : isBrowseAll && hasBrowseContent ? (
          <>
            {openCategories.map((cat) => {
              const inDivision = displayedBrands.filter((b) => b.category_slug === cat.slug);
              if (inDivision.length === 0) return null;
              return (
                <section key={cat.slug} aria-labelledby={`division-${cat.slug}`}>
                  <div className="b-div-head">
                    <h2 className="h3" id={`division-${cat.slug}`}>
                      <Link to={`/brands/${cat.slug}`} className="no-underline">
                        {cat.name}
                      </Link>
                    </h2>
                    <span className="num">
                      {inDivision.length} {inDivision.length === 1 ? "brand" : "brands"}
                    </span>
                  </div>
                  {cat.description ? <p className="b-note mt-3">{cat.description}</p> : null}
                  <DivisionDesks
                    desks={deskState.desks}
                    categorySlugs={[cat.slug]}
                    testId={`division-desk-${cat.slug}`}
                  />
                  <ul className="logos" role="list">
                    {inDivision.map(renderBrandCard)}
                  </ul>
                </section>
              );
            })}

            {regulatedCategories.length > 0 ? (
              <section aria-labelledby="division-adult" data-testid="adult-division-doors">
                <div className="b-div-head">
                  <h2 className="h3" id="division-adult">
                    For adults 21 and over
                  </h2>
                  <span className="num">
                    {regulatedBrandTotal} {regulatedBrandTotal === 1 ? "brand" : "brands"}
                  </span>
                </div>
                <p className="b-note mt-3">
                  Beer, wine, liquor and tobacco open behind a 21+ age check. No logos or photos of
                  these brands appear on this page, and tobacco stays text-only.
                </p>
                <div className="doors21">
                  {regulatedCategories.map((cat) => (
                    <Link
                      key={cat.slug}
                      to={cat.slug === "tobacco" ? "/brands/tobacco" : `/brands/${cat.slug}`}
                      className="card door21"
                      data-testid={`division-tile-${cat.slug}`}
                    >
                      <span className="tag21">21+</span>
                      <h3 className="h3">{cat.name}</h3>
                      <p>
                        {cat.brand_count} {cat.brand_count === 1 ? "listing" : "listings"}.{" "}
                        {cat.slug === "tobacco"
                          ? "Corporate manufacturer names only."
                          : "Confirm you are 21 or over to browse."}
                      </p>
                      <span className="go">
                        Verify age to view <span aria-hidden="true">→</span>
                      </span>
                    </Link>
                  ))}
                </div>
                <DivisionDesks
                  desks={deskState.desks}
                  categorySlugs={regulatedCategories
                    .map((cat) => cat.slug)
                    .filter((slug) => slug !== "tobacco")}
                  testId="division-desk-adult"
                />
              </section>
            ) : null}
          </>
        ) : (
          <section aria-labelledby="brands-results-heading">
            <div className="b-div-head">
              <h2 id="brands-results-heading" className="h3">
                {resultsHeading}
              </h2>
              <span className="num">
                {displayedBrands.length} {displayedBrands.length === 1 ? "brand" : "brands"}
              </span>
            </div>
            {!fixedCategory && activeCategoryMeta?.description && !urlQuery.trim() ? (
              <p className="b-note mt-3" data-testid="brands-division-note">
                {activeCategoryMeta.description}
              </p>
            ) : null}
            {activeCategory && activeCategory !== "tobacco" ? (
              <DivisionDesks
                desks={deskState.desks}
                categorySlugs={[activeCategory]}
                testId={`division-desk-${activeCategory}`}
              />
            ) : null}

            {displayedBrands.length === 0 ? (
              <div
                data-testid="brands-empty-state"
                className="grid gap-3 border-b border-line py-8"
              >
                <p className="h3 m-0">
                  {onlyNewArrivals
                    ? "No new arrivals right now"
                    : urlQuery.trim()
                      ? "No matching brands found"
                      : "No brands listed for this filter"}
                </p>
                <p className="m-0 max-w-[60ch] text-ink-2">
                  {onlyNewArrivals
                    ? "Check back soon for new launches, or browse the full portfolio."
                    : "Try a different name, or clear the division and island filters. For anything else, call (671) 477-1826."}
                </p>
                {hasAnyFilter && (
                  <div className="pt-2">
                    <button type="button" onClick={clearAllFilters} className="btn btn-primary">
                      {onlyNewArrivals ? "Show all brands" : "Clear filters"}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <ul className="logos" role="list">
                {displayedBrands.map(renderBrandCard)}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
