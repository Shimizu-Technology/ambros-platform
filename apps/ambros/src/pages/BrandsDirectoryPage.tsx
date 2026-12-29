import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { Search, Sparkles, X } from "lucide-react";
import {
  brandDestination,
  brandsDirectoryLede,
  fetchPublicBrandCategories,
  fetchPublicBrands,
  isBrandDivisionSlug,
  isPlaceholderBrandSummary,
  type BrandDivisionSlug,
  type PublicBrandCategory,
  type PublicBrandItem,
} from "../lib/brands";
import { OCEANIA_HUB_LINKS } from "../lib/oceania";
import { brandProduct } from "../lib/brandProducts";
import { searchBrands } from "../lib/brandSearch";
import { brandInquiryUrl, useBrandBranches } from "../lib/brandInquiry";
import { brandContacts, needsOperator } from "../lib/brandDesks";
import {
  desksForCategory,
  telHref,
  useContactDesks,
  type PublicContactDesk,
} from "../lib/contactDesks";
import { DeskDirectoryNotice, DivisionDesks } from "../components/ContactDeskDirectory";
import { BrandPlate } from "../components/BrandPlate";
import { ChipRow } from "../components/ChipRow";
import { usePageSearchParams } from "../lib/pageSearchParams";
import { usePageTitle } from "../lib/pageTitle";

/**
 * Card badge as one line of plain text ("New arrival"). It never wraps: on a very narrow
 * card the line ends in an ellipsis instead.
 */
function CardBadges({ isNew }: { isNew: boolean }) {
  if (!isNew) return null;
  return (
    <span className="card-badges" data-testid="brand-card-badges">
      <span className="card-badge-new">New arrival</span>
    </span>
  );
}

// The scroll manager restores the page position separately. Associate focus with the
// history entry so a fresh visit to the same URL doesn't take focus away from search.
const returnCards = new Map<string, number>();

const wantsNew = (params: URLSearchParams) => ["1", "true"].includes(params.get("new") ?? "");

export interface BrandsDirectoryPageProps {
  fixedCategory?: BrandDivisionSlug | null;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialCategories?: PublicBrandCategory[];
  initialBrands?: PublicBrandItem[];
  initialContactDesks?: PublicContactDesk[];
}

/**
 * Spec v8 §4.0: the Ambros site has no age gate. Every division, including beer, wine and
 * liquor, is an ordinary open directory with logos and detail pages. Tobacco alone stays a
 * text-only corporate list on /brands/tobacco and never appears in search.
 */
export function BrandsDirectoryPage({
  fixedCategory = null,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialCategories,
  initialBrands,
  initialContactDesks,
}: BrandsDirectoryPageProps) {
  const navigate = useNavigate();
  const { key: locationKey } = useLocation();
  const results = useRef<HTMLDivElement>(null);
  // Text-only desks per division (spec §2 item 11a); never gated, never imagery.
  // The island-row control the visitor just used, so its ChipRow scrolls to that control
  // (several toggles in the row can be pressed at once).
  const [changedChip, setChangedChip] = useState<string | null>(null);
  const deskState = useContactDesks({
    apiBaseUrl,
    skipRemoteFetch,
    initialDesks: initialContactDesks,
  });
  const { ready, searchParams, latest, setSearchParams } = usePageSearchParams();

  const urlQuery = searchParams.get("q") ?? "";
  const urlCategoryRaw = (searchParams.get("category") ?? "").trim().toLowerCase();
  const activeCategory: BrandDivisionSlug | "" =
    fixedCategory ?? (isBrandDivisionSlug(urlCategoryRaw) ? urlCategoryRaw : "");
  const { territory: activeTerritory, marketId: activeMarketId } = brandDestination(searchParams);
  const onlyNewArrivals = wantsNew(searchParams);
  // FSM and Marshall Islands export markets (served from Guam) come from the branches API.
  const branches = useBrandBranches(apiBaseUrl, skipRemoteFetch);
  const serviceMarkets = branches
    .flatMap((branch) => branch.service_markets ?? [])
    .sort((x, y) => x.sort_order - y.sort_order);
  const market = serviceMarkets.find((m) => m.id === activeMarketId);
  const island = OCEANIA_HUB_LINKS.find((hub) => hub.slug === activeTerritory);
  const {
    phone,
    href: phoneLink,
    desks,
  } = brandContacts(branches, deskState.desks, island?.slug ?? "guam-hq");

  const searchInput = useRef<HTMLInputElement>(null);
  const [searchDraft, setSearchDraft] = useState(urlQuery);
  // A link or Back changes the box. The visitor's own typing (a REPLACE) must not come back from
  // the URL, which is trimmed and a step behind: it would undo a space or the newest letters.
  const navigationType = useNavigationType();
  const typed = navigationType === "REPLACE";
  useEffect(() => {
    if (!typed) setSearchDraft(urlQuery);
  }, [urlQuery, typed]);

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

  // Division selection and ranked text search happen locally.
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
    if (!ready) return;

    const controller = new AbortController();
    let active = true;
    setBrandsLoading(true);
    setBrandsError(null);

    void fetchPublicBrands(
      {
        territory: activeTerritory,
        serviceMarketId: activeMarketId,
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
    ready,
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
    const next = latest();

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
      next.delete("market");
      if (patch.territory) next.set("territory", patch.territory);
      else next.delete("territory");
    }

    if (patch.market !== undefined) {
      next.delete("territory");
      if (patch.market) next.set("market", patch.market);
      else next.delete("market");
    }

    if (patch.newArrivals !== undefined) {
      if (patch.newArrivals) next.set("new", "1");
      else next.delete("new");
    }

    setSearchParams(next);
  }

  function clearAllFilters() {
    setSearchDraft("");
    if (fixedCategory) {
      navigate("/brands");
    } else {
      setSearchParams(new URLSearchParams());
    }
  }

  const portfolio = useMemo(
    () =>
      brands.filter(
        (brand) =>
          !brand.is_tobacco_corporate_only &&
          brand.category_slug !== "tobacco" &&
          (!activeTerritory || brand.territory_slugs.includes(activeTerritory)) &&
          (activeMarketId === null || brand.service_market_ids.includes(activeMarketId)) &&
          (!onlyNewArrivals || brand.is_new_arrival),
      ),
    [brands, activeTerritory, activeMarketId, onlyNewArrivals],
  );

  const {
    matches: displayedBrands,
    suggestion,
    beerFormat,
    browse,
  } = useMemo(
    () =>
      searchBrands(
        activeCategory
          ? portfolio.filter((brand) => brand.category_slug === activeCategory)
          : portfolio,
        urlQuery,
      ),
    [portfolio, activeCategory, urlQuery],
  );

  useEffect(() => {
    if (!ready || navigationType !== "POP" || brandsLoading || categoriesLoading) return;
    const id = returnCards.get(locationKey);
    if (id === undefined) return;
    returnCards.delete(locationKey);
    if (document.activeElement === document.body) {
      results.current
        ?.querySelector<HTMLElement>(`[data-brand-id="${id}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [locationKey, navigationType, ready, brandsLoading, categoriesLoading]);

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

  const isBrowseAll = !hasAnyFilter && !fixedCategory;
  // Tobacco is a text-only corporate list on its own page, never a logo grid.
  const tobaccoCategory =
    categories.find((cat) => cat.slug === "tobacco" && cat.brand_count > 0) ?? null;
  const browseCategories = categories.filter((cat) => cat.slug !== "tobacco");
  // Unfiltered browsing with nothing to show falls through to the empty state below.
  const visibleDivisions = browseCategories.filter((cat) =>
    displayedBrands.some((brand) => brand.category_slug === cat.slug),
  );
  const hasBrowseContent = tobaccoCategory !== null || visibleDivisions.length > 0;

  const destination = activeMarketId
    ? `?market=${activeMarketId}`
    : island
      ? `?territory=${island.slug}`
      : "";
  const office = island?.label ?? "Guam";
  const deskCategory = activeCategory || (beerFormat ? "beer" : "");
  const renderBrandCard = (brand: PublicBrandItem) => {
    const summary =
      brand.summary && !isPlaceholderBrandSummary(brand.summary, brand.supplier_name)
        ? brand.summary
        : null;
    const desk = needsOperator(brand) ? undefined : desksForCategory(desks, brand.category_slug)[0];
    const contactNumber = [desk?.phone, desk?.main_line_phone, phone].find((number) =>
      telHref(number),
    );
    const contactHref = telHref(contactNumber);
    const body = (
      <BrandPlate
        name={brand.name}
        logo={brand.logo_media}
        size="card"
        fallbackCaption={summary ? undefined : brandProduct(brand)?.type}
      >
        {summary || brand.is_new_arrival ? (
          <>
            {summary ? (
              <span className="line-clamp-2 text-[13.5px] font-normal text-ink-2">{summary}</span>
            ) : null}
            <CardBadges isNew={brand.is_new_arrival} />
          </>
        ) : null}
      </BrandPlate>
    );

    return (
      <li key={brand.slug ?? brand.id}>
        <article
          data-testid={`brand-card-${brand.slug ?? brand.id}`}
          className="flex h-full min-w-0 flex-col"
        >
          {brand.slug ? (
            <Link
              to={`/brands/${brand.slug}${destination}`}
              data-brand-id={brand.id}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                if (returnCards.size >= 50) returnCards.delete(returnCards.keys().next().value!);
                returnCards.set(locationKey, brand.id);
              }}
              className="card logo grow"
            >
              {body}
            </Link>
          ) : (
            <div className="card logo grow">{body}</div>
          )}
          {!isBrowseAll && !deskCategory && contactHref && (
            <a
              className="text-link mt-2 grid min-h-11 content-center text-[14px] [overflow-wrap:anywhere]"
              href={contactHref}
            >
              <span>
                {desk ? desk.name : "Main line"} · {office}
              </span>
              <span>{contactNumber}</span>
            </a>
          )}
        </article>
      </li>
    );
  };

  const hasUnassigned = displayedBrands.some(needsOperator);
  const operatorOnly = hasUnassigned && displayedBrands.every(needsOperator);
  const visibleDeskCategory =
    displayedBrands.length && !operatorOnly && deskCategory !== "tobacco" ? deskCategory : "";
  const showOperatorNote = deskCategory ? hasUnassigned : Boolean(urlQuery.trim()) && operatorOnly;

  function operatorNote(visibleCategory: string) {
    const explained = desksForCategory(desks, visibleCategory).some((desk) =>
      /infant formula or jerky[^.]*\boperator\b/i.test(desk.description ?? ""),
    );
    if (explained) return null;
    const query = urlQuery.trim();
    const product = /milk|formula/i.test(query)
      ? "infant formula"
      : /jerky/i.test(query)
        ? "jerky"
        : "infant formula or jerky";
    return <p className="b-note mt-3">For {product}, ask the operator to connect you.</p>;
  }

  const mainLine = phoneLink && (
    <a
      href={phoneLink}
      className="text-link inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-1"
    >
      <span>Call the {island?.label ?? "Guam"} main line</span>
      <span>{phone}</span>
    </a>
  );
  const countLabel = `${displayedBrands.length} ${displayedBrands.length === 1 ? "brand" : "brands"}`;
  const emptyLabel = urlQuery.trim()
    ? `No brands match “${urlQuery.trim()}”`
    : onlyNewArrivals
      ? "No new arrivals right now"
      : "No brands listed for this filter";
  const showCount = !activeTerritory && activeMarketId === null;
  const catalogueTotal = browseCategories.reduce((sum, cat) => sum + (cat.brand_count ?? 0), 0);
  const inquiryUrl = brandInquiryUrl({ q: urlQuery }, activeTerritory, "general", market?.name);
  const announcement = displayedBrands.length
    ? `${showCount ? countLabel : "Results updated"}${urlQuery.trim() ? ` for “${urlQuery.trim()}”` : ""}.`
    : `${emptyLabel}.${suggestion ? ` Did you mean ${suggestion}?` : ""}`;
  const resultsHeading = urlQuery.trim()
    ? `Results for “${urlQuery.trim()}”`
    : onlyNewArrivals
      ? "New arrivals"
      : activeCategoryMeta
        ? activeCategoryMeta.name
        : destination
          ? "Brand results"
          : "All brands";

  return (
    <div data-testid="brands-directory-page">
      {/* Keep the all-islands count on the short line so toggling an island
          never reflows the paragraph above the filters. */}
      <div className="wrap page-intro">
        <p className="kicker">
          Our brands
          {fixedCategoryMeta && ` · ${fixedCategoryMeta.name}`}
          {!fixedCategory && showCount && catalogueTotal > 0 && ` · ${catalogueTotal} total`}
        </p>
        <h1 id="brands-page-heading" className="h1 h1--page">
          {fixedCategoryMeta ? fixedCategoryMeta.name : "Brand portfolio"}
        </h1>
        <p className="lede">{fixedCategoryMeta?.description || brandsDirectoryLede(null)}</p>
      </div>

      <div className="b-tools">
        <div className="b-search-bar">
          <div className="wrap">
            <div className="b-search" role="search">
              <Search aria-hidden="true" />
              <label htmlFor="brands-search-input" className="sr-only">
                Search brands by name, product, division or supplier
              </label>
              <input
                ref={searchInput}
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
                placeholder="Search brands or products"
              />
              <a
                href="#brand-results"
                className="skip"
                onClick={(event) => {
                  event.preventDefault();
                  const target =
                    results.current?.querySelector<HTMLElement>("a[data-brand-id]") ??
                    results.current;
                  target?.focus({ preventScroll: true });
                  target?.scrollIntoView({ block: "start" });
                }}
              >
                Skip to results
              </a>
              {searchDraft.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchDraft("");
                    updateFilters({ q: "" });
                    searchInput.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0.5 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-ink-2"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="wrap">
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
                {showCount && (
                  <span className="n">
                    {cat.slug === "tobacco"
                      ? cat.brand_count
                      : brandsLoading || brandsError
                        ? "…"
                        : portfolio.filter((brand) => brand.category_slug === cat.slug).length}
                  </span>
                )}
              </button>
            ))}
          </ChipRow>

          <ChipRow
            label="Filter by island and new arrivals"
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
                updateFilters({ newArrivals: !wantsNew(latest()) });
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

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {brandsLoading || categoriesLoading || brandsError || categoriesError ? "" : announcement}
      </p>
      <div
        id="brand-results"
        ref={results}
        tabIndex={-1}
        className="brand-results wrap relative grid gap-16 pt-10 pb-[var(--space)]"
      >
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
            {mainLine && <p className="m-0 text-ink-2">{mainLine}</p>}
            {visibleDivisions.map((cat) => {
              const inDivision = displayedBrands.filter((b) => b.category_slug === cat.slug);
              // A desk shared across divisions appears with the first one on this page.
              const divisionDesks = desks.filter(
                (desk) =>
                  visibleDivisions.find((division) =>
                    desk.brand_category_slugs.includes(division.slug),
                  ) === cat,
              );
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
                  {inDivision.some(needsOperator) && operatorNote(cat.slug)}
                  <DivisionDesks
                    desks={divisionDesks}
                    categorySlugs={[cat.slug]}
                    testId={`division-desk-${cat.slug}`}
                  />
                  <ul className="logos" role="list">
                    {inDivision.map(renderBrandCard)}
                  </ul>
                </section>
              );
            })}

            {tobaccoCategory ? (
              <section aria-labelledby="division-tobacco" data-testid="tobacco-division-door">
                <div className="b-div-head">
                  <h2 className="h3" id="division-tobacco">
                    {tobaccoCategory.name}
                  </h2>
                  <span className="num">
                    {tobaccoCategory.brand_count}{" "}
                    {tobaccoCategory.brand_count === 1 ? "listing" : "listings"}
                  </span>
                </div>
                <div className="b-doors">
                  <Link
                    to="/brands/tobacco"
                    className="card b-door"
                    data-testid="division-tile-tobacco"
                  >
                    <h3 className="h3">Tobacco manufacturers</h3>
                    <p>Corporate manufacturer names only, as plain text.</p>
                    <span className="go">
                      See the list <span aria-hidden="true">&rarr;</span>
                    </span>
                  </Link>
                </div>
              </section>
            ) : null}
          </>
        ) : (
          <section aria-labelledby="brands-results-heading" className="min-w-0">
            <div className="b-div-head">
              <h2 id="brands-results-heading" className="h3 min-w-0 [overflow-wrap:anywhere]">
                {resultsHeading}
              </h2>
              {showCount && <span className="num">{countLabel}</span>}
            </div>
            {(island || market) && (
              <div className="mt-3">
                <Link to={inquiryUrl} className="text-link inline-flex min-h-11 items-center">
                  Ask what we carry for your island
                </Link>
              </div>
            )}
            {market && <p className="b-note mt-3">For {market.name}, contact our Guam office.</p>}
            {browse && (
              <Link
                to={`/brands/${browse}${destination}`}
                className="text-link inline-flex min-h-11 items-center"
              >
                Browse all {browse} brands
              </Link>
            )}
            {beerFormat && displayedBrands.length > 0 && (
              <p className="b-note mt-3">
                Showing beer brands. Call to check which are available on draft or in kegs.
              </p>
            )}
            {!fixedCategory && activeCategoryMeta?.description && !urlQuery.trim() ? (
              <p className="b-note mt-3" data-testid="brands-division-note">
                {activeCategoryMeta.description}
              </p>
            ) : null}
            {displayedBrands.length > 0 && deskCategory && <div className="mt-3">{mainLine}</div>}
            {showOperatorNote && operatorNote(visibleDeskCategory)}
            {visibleDeskCategory ? (
              <DivisionDesks
                desks={desks}
                categorySlugs={[visibleDeskCategory]}
                testId={`division-desk-${visibleDeskCategory}`}
              />
            ) : null}

            {displayedBrands.length === 0 ? (
              <div
                data-testid="brands-empty-state"
                className="grid grid-cols-1 gap-3 border-b border-line py-8"
              >
                <p className="h3 m-0 [overflow-wrap:anywhere]">{emptyLabel}</p>
                {suggestion && (
                  <button
                    type="button"
                    className="text-link min-h-11 justify-self-start"
                    onClick={() => {
                      setSearchDraft(suggestion);
                      updateFilters({ q: suggestion });
                      searchInput.current?.focus();
                    }}
                  >
                    Did you mean {suggestion}?
                  </button>
                )}
                <p className="m-0 max-w-[60ch] text-ink-2">
                  {onlyNewArrivals && !urlQuery.trim()
                    ? "Check back soon for new launches, or browse the full portfolio."
                    : "Try another search or ask us about availability."}
                </p>
                <div className="flex flex-wrap gap-3 pt-2">
                  {hasAnyFilter && (
                    <button type="button" onClick={clearAllFilters} className="btn btn-primary">
                      {onlyNewArrivals ? "Show all brands" : "Clear filters"}
                    </button>
                  )}
                  <Link
                    to={inquiryUrl}
                    className="btn btn-secondary"
                    data-testid="brands-empty-contact"
                  >
                    Contact us
                  </Link>
                  {mainLine}
                </div>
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
