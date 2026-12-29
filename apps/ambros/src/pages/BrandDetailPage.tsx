import "./BrandDetailPage.css";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Phone,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  TOBACCO_STATUTORY_NOTICE,
  brandDestination,
  fetchPublicBrandDetail,
  isPlaceholderBrandSummary,
  isSafeExternalHttpsUrl,
  type PublicBrandDetailResponse,
} from "../lib/brands";
import { applyNoindex } from "../lib/noindex";
import { applyDocumentOgMeta } from "../lib/ogMeta";
import { usePageTitle } from "../lib/pageTitle";
import { useContactDesks, type PublicContactDesk } from "../lib/contactDesks";
import { DeskDirectoryNotice, DivisionDesks } from "../components/ContactDeskDirectory";
import { ChipRow } from "../components/ChipRow";
import { BrandPlate } from "../components/BrandPlate";
import { brandProduct } from "../lib/brandProducts";
import { islandCoverage } from "../lib/brandDetail";
import { brandInquiryUrl, useBrandBranches } from "../lib/brandInquiry";
import { brandContacts, deskLabel, needsOperator } from "../lib/brandDesks";

export interface BrandDetailPageProps {
  slugOverride?: string;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBrandDetail?: PublicBrandDetailResponse | null;
  initialContactDesks?: PublicContactDesk[];
}

/**
 * Spec v8 §4.0: no age gate. Every brand detail page, beer, wine and liquor included, opens
 * directly on a cold load with its logo and imagery (served under the API's brand-page media
 * rule). Tobacco listings stay plain corporate text with the statutory notice.
 */
export function BrandDetailPage({
  slugOverride,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBrandDetail,
  initialContactDesks,
}: BrandDetailPageProps) {
  // The division's desk stands in for a per-flavor catalog (spec Out of Scope): who to call.
  const deskState = useContactDesks({
    apiBaseUrl,
    skipRemoteFetch,
    initialDesks: initialContactDesks,
  });
  const branches = useBrandBranches(apiBaseUrl, skipRemoteFetch);
  const [searchParams] = useSearchParams();
  const params = useParams<{ slug?: string; slugOrCategory?: string }>();
  const slug = (slugOverride ?? params.slug ?? params.slugOrCategory ?? "").trim().toLowerCase();

  const [detail, setDetail] = useState<PublicBrandDetailResponse | null>(
    initialBrandDetail ?? null,
  );
  const [loading, setLoading] = useState(!initialBrandDetail);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (initialBrandDetail) {
      setDetail(initialBrandDetail);
      setLoading(false);
      setNotFound(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setNotFound(false);
    setError(null);

    void fetchPublicBrandDetail(slug, skipRemoteFetch ? "" : apiBaseUrl, controller.signal).then(
      (result) => {
        if (!active) return;
        if (result.status === "ok") {
          setDetail(result.data);
          setNotFound(false);
          setError(null);
        } else if (result.status === "not_found") {
          setDetail(null);
          setNotFound(true);
          setError(null);
        } else {
          setDetail(null);
          setNotFound(false);
          setError(result.message);
        }
        setLoading(false);
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [slug, apiBaseUrl, skipRemoteFetch, initialBrandDetail, retryCount]);

  // Update document title & OG metadata and restore previous values cleanly on unmount
  useEffect(() => {
    if (!detail) return;
    const title = detail.og.og_title || detail.og.title;
    const description = detail.og.og_description || detail.og.description;
    const ogImage = detail.brand.is_tobacco_corporate_only
      ? null
      : (detail.og.og_image ?? detail.og.image_url ?? null);

    return applyDocumentOgMeta({ title, description, ogImage });
  }, [detail]);

  usePageTitle(notFound ? "Brand not found" : null);

  // Not-found brands and tobacco manufacturers stay out of search, production included.
  const keepOutOfSearch =
    notFound ||
    detail?.brand.is_tobacco_corporate_only === true ||
    detail?.brand.category_slug === "tobacco";
  useEffect(() => {
    if (!keepOutOfSearch) return undefined;
    return applyNoindex(document);
  }, [keepOutOfSearch]);

  if (loading) {
    return (
      <section
        data-testid="brand-detail-loading"
        // A screen tall so the footer starts below the fold and doesn't jump when the page loads.
        className="ambros-wrap page-top pb-16 space-y-4 min-h-[var(--vh-stable)]"
        role="status"
        aria-live="polite"
      >
        <div className="h-6 w-40 animate-pulse bg-paper-2" />
        <div className="h-12 w-2/3 animate-pulse bg-paper-2" />
        <div className="h-44 w-full animate-pulse bg-paper-2" />
      </section>
    );
  }

  if (notFound) {
    return (
      <section
        className="ambros-wrap page-top pb-16 min-h-[var(--vh-stable)]"
        data-testid="brand-detail-not-found"
      >
        <div className="max-w-xl space-y-4">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Brand not found.
          </h1>
          <p className="m-0 text-[15.5px] text-ink-2">
            We could not find that brand in the Ambros Inc. portfolio. Browse the six brand
            divisions and the separate tobacco list.
          </p>
          <Link to="/brands" className="ambros-btn ambros-btn--red">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to brand portfolio</span>
          </Link>
        </div>
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section
        className="ambros-wrap page-top pb-16 min-h-[var(--vh-stable)]"
        data-testid="brand-detail-error"
      >
        <div role="alert" className="max-w-xl space-y-4">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Unable to load brand
          </h1>
          <p className="m-0 text-[15.5px] text-ink-2">
            {error ?? "We could not load this brand right now. Please try again."}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="ambros-btn ambros-btn--red"
            >
              Retry
            </button>
            <Link to="/brands" className="ambros-btn ambros-btn--line">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to brand portfolio</span>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const { brand, territories } = detail;

  // Tobacco corporate-only detail: strictly plain text + Guam 11 GCA Ch. 6 notice, ZERO imagery
  if (brand.is_tobacco_corporate_only) {
    return (
      <article data-testid="brand-detail-tobacco-corporate">
        <section className="page-band text-ink">
          <div className="ambros-wrap space-y-4">
            <Link to="/brands/tobacco" className="back-link">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Tobacco division</span>
            </Link>
            <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,4rem)] font-bold uppercase leading-[0.94] text-ink [overflow-wrap:anywhere]">
              {brand.corporate_name || brand.supplier_name || brand.name}
            </h1>
          </div>
        </section>

        <div className="ambros-wrap py-10 sm:py-14 space-y-6">
          <div role="note" className="flex items-start gap-3 border-l-4 border-red py-1 pl-4">
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0"
              style={{ color: "var(--red-ink)" }}
              aria-hidden="true"
            />
            <p className="m-0 text-[15px] leading-[1.55] text-ink">
              {brand.statutory_notice || TOBACCO_STATUTORY_NOTICE}
            </p>
          </div>

          {territories.length > 0 && (
            <div className="space-y-2">
              <h2 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-ink">
                Islands served
              </h2>
              <ChipRow label="Islands served" testId="tobacco-territories">
                {territories.map((t) => (
                  <Link
                    key={t.slug}
                    to={`/oceania/${t.slug}`}
                    className="inline-flex min-h-11 items-center rounded-[10px] border border-line bg-paper-2 px-3 text-[14px] font-semibold text-ink no-underline hover:border-ink"
                  >
                    {t.name}
                  </Link>
                ))}
              </ChipRow>
            </div>
          )}
        </div>
      </article>
    );
  }

  const safeExternalUrl = isSafeExternalHttpsUrl(brand.external_url) ? brand.external_url : null;
  const realSummary =
    brand.summary && !isPlaceholderBrandSummary(brand.summary, brand.supplier_name)
      ? brand.summary.trim()
      : null;
  const division = detail.division ?? null;
  const divisionName = division?.name ?? brand.category_name;
  const { territory, marketId } = brandDestination(searchParams);
  const market = marketId
    ? (detail.service_markets.find((item) => item.id === marketId) ??
      branches
        .flatMap((office) => office.service_markets ?? [])
        .find((item) => item.id === marketId))
    : undefined;
  // Export destinations have one handling office. Elsewhere offer all island desks.
  const islands = islandCoverage([])
    .filter((row) => !marketId || row.slug === "guam-hq")
    .map((row) => {
      const { phone, href, desks } = brandContacts(branches, deskState.desks, row.slug);
      const assigned = needsOperator(brand)
        ? []
        : desks.filter((desk) => desk.brand_category_slugs.includes(brand.category_slug));
      return {
        ...row,
        phone,
        href,
        desks: assigned,
        inquiry: brandInquiryUrl(
          { brand: brand.name, desk: assigned[0]?.slug },
          row.slug,
          "general",
          market?.name,
        ),
      };
    });
  const selectedIsland = islands.find((row) => row.slug === territory);
  const branch = selectedIsland ?? islands[0]!;
  const orderContact = branch.desks[0]?.name
    ? `the ${deskLabel(branch.desks[0].name)} in ${branch.island}`
    : `the ${branch.island} office`;
  const islandSearch = marketId
    ? `?market=${marketId}`
    : selectedIsland
      ? `?territory=${selectedIsland.slug}`
      : "";
  const brandPath = (slug: string) => `/brands/${slug}${islandSearch}`;
  const divisionHref = brandPath(brand.category_slug);
  const supplier = (brand.supplier_name ?? "").trim();
  const related = (detail.related_brands ?? []).filter(
    (item) => item.slug && item.category_slug !== "tobacco",
  );
  const otherDivisionBrands = Math.max(0, (division?.brand_count ?? 0) - 1);

  return (
    <article data-testid="brand-detail-content">
      <section className="page-band text-ink">
        <div className="ambros-wrap space-y-5">
          <Link to={`/brands${islandSearch}`} className="back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All brands</span>
          </Link>

          <div className="bd-head">
            <div className="grid min-w-0 grid-cols-1 gap-5">
              <ChipRow label="About this brand" inset="var(--gutter)" className="chip-row--tags">
                <Link
                  to={divisionHref}
                  className="ambros-display inline-flex min-h-11 items-center rounded-full bg-mat px-3 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink no-underline shadow-[0_0_0_1px_var(--line)] hover:bg-paper-2"
                >
                  {brand.category_name}
                </Link>
                {brand.is_new_arrival && (
                  <span className="ambros-display inline-flex items-center gap-1 rounded-full bg-mat px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-[0.12em] text-ink">
                    <Sparkles className="h-3.5 w-3.5 text-red-ink" aria-hidden="true" />
                    <span>New arrival</span>
                  </span>
                )}
              </ChipRow>

              <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.6vw,4.5rem)] font-bold uppercase leading-[0.94] text-ink [overflow-wrap:anywhere]">
                {brand.name}.
              </h1>

              <p className="m-0 text-lg font-semibold text-ink" data-testid="brand-product">
                {brandProduct(brand)?.type ?? divisionName}
              </p>
              <p className="lede [overflow-wrap:anywhere]" data-testid="brand-detail-lede">
                {realSummary ??
                  `Ask ${orderContact} about case sizes and pricing. Include the quantity you need.`}
              </p>

              <div className="bd-actions">
                <Link
                  to={{ search: islandSearch, hash: "#how-to-order" }}
                  className="ambros-btn ambros-btn--red"
                >
                  <span>How to order</span>
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </Link>
                {safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--line"
                  >
                    <span>Official brand website</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                )}
              </div>
            </div>

            <div className="bd-head-plate">
              <BrandPlate name={brand.name} logo={brand.logo_media} testId="brand-detail-plate" />
            </div>
          </div>
        </div>
      </section>

      <div className="ambros-wrap pt-8 sm:pt-10">
        <dl className="bd-facts" data-testid="brand-detail-facts">
          <div className="bd-fact">
            <dt>Division</dt>
            <dd>
              <Link to={divisionHref} className="bd-fact-link">
                {divisionName}
              </Link>
              {division && division.brand_count > 0 ? (
                <span className="bd-fact-sub">
                  {division.brand_count} {division.brand_count === 1 ? "brand" : "brands"}
                </span>
              ) : null}
            </dd>
          </div>
          {supplier ? (
            <div className="bd-fact">
              <dt>Supplier</dt>
              <dd>{supplier}</dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="ambros-wrap py-10 sm:py-14">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-16">
          <div className="space-y-10">
            {brand.hero_media?.url && (
              <div className="overflow-hidden rounded-[2px]">
                <img
                  src={brand.hero_media.url}
                  alt={brand.hero_media.alt_text}
                  className="max-h-[420px] w-full object-cover"
                  decoding="async"
                />
              </div>
            )}

            {/* The brand's own summary is the lede above; tasting notes, when staff wrote them,
                sit here, then what the division carries (from the division's own record). */}
            {brand.tasting_notes ? (
              <section className="grid gap-3" aria-labelledby="brand-notes-title">
                <h2 id="brand-notes-title" className="h3 m-0">
                  Profile &amp; notes
                </h2>
                <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.65] text-ink">
                  {brand.tasting_notes}
                </p>
              </section>
            ) : null}

            {division?.description ? (
              <section
                className="grid justify-items-start gap-3"
                aria-labelledby="brand-division-title"
              >
                <h2 id="brand-division-title" className="h3 m-0">
                  The {divisionName} division
                </h2>
                <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.65] text-ink">
                  {division.description}
                </p>
                <Link to={divisionHref} className="text-link text-link--cta">
                  {/* The heading names the division, so the link stays short enough for one
                      line at 390px, even for "Specialty, Household & Industrial". */}
                  <span>
                    See all {division.brand_count} {division.brand_count === 1 ? "brand" : "brands"}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </section>
            ) : null}

            <section className="grid gap-4" aria-labelledby="brand-islands-title">
              <h2 id="brand-islands-title" className="h3 m-0 scroll-mt-24">
                {market
                  ? `Ask about availability on ${market.name}`
                  : "Ask about availability on your island"}
              </h2>
              <ul className="bd-islands" data-testid="brand-availability-hubs">
                {islands.map((row) => {
                  const { phone, href } = row;
                  return (
                    <li key={row.slug} className="bd-island">
                      <Link to={`/oceania/${row.slug}`} className="bd-island-name">
                        <span className="bd-island-code" aria-hidden="true">
                          {row.code}
                        </span>
                        {row.island}
                      </Link>
                      {href && (
                        <a
                          href={href}
                          className="text-link"
                          aria-label={`Call ${row.island}, ${phone}`}
                        >
                          <Phone className="h-4 w-4" aria-hidden="true" />
                          {phone}
                        </a>
                      )}
                      <Link
                        to={row.inquiry}
                        className="text-link"
                        aria-label={`Ask about this brand on ${market?.name ?? row.island}`}
                      >
                        Ask about this brand
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <section
            id="how-to-order"
            className="hair-section space-y-5 lg:border-t-[1.5px] lg:border-ink"
            aria-labelledby="brand-order-title"
          >
            <div className="grid gap-3">
              <p className="kicker">For retailers &amp; restaurants</p>
              <h2 id="brand-order-title" className="h3 m-0 [overflow-wrap:anywhere]">
                How to order {brand.name}
              </h2>
              <p className="m-0 text-[15px] leading-[1.55] text-ink-2">
                {market ? (
                  <>
                    For {market.name}, contact our Guam office
                    {branch.href ? (
                      <>
                        {" "}
                        at{" "}
                        <a
                          className="text-link inline-flex min-h-11 items-center"
                          href={branch.href}
                        >
                          {branch.phone}
                        </a>
                      </>
                    ) : null}{" "}
                    for wholesale pricing, case packs and orders.
                  </>
                ) : deskState.status === "ok" && !branch.desks.length ? (
                  <>
                    Call your{" "}
                    <Link
                      className="text-link"
                      to={{ search: islandSearch, hash: "#brand-islands-title" }}
                    >
                      island’s main line
                    </Link>{" "}
                    and ask the operator to connect you.
                  </>
                ) : (
                  <>
                    Contact your{" "}
                    <Link
                      className="text-link"
                      to={{ search: islandSearch, hash: "#brand-islands-title" }}
                    >
                      island office
                    </Link>{" "}
                    for wholesale pricing, case packs and orders.
                  </>
                )}
              </p>
            </div>
            {brand.category_slug !== "tobacco" ? (
              <>
                <DeskDirectoryNotice state={deskState} onRetry={deskState.retry} />
                <DivisionDesks
                  desks={branch.desks}
                  categorySlugs={[brand.category_slug]}
                  testId="brand-detail-desk"
                  headingLevel="h3"
                />
              </>
            ) : null}
            <div className="flex flex-col gap-3 pt-1">
              <Link to={branch.inquiry} className="ambros-btn ambros-btn--red w-full">
                <span>Ask about this brand</span>
              </Link>
              <Link
                to={brandInquiryUrl(
                  { brand: brand.name },
                  branch.slug,
                  "new_account",
                  market?.name,
                )}
                className="ambros-btn ambros-btn--line w-full"
              >
                <span>Open a wholesale account</span>
              </Link>
              <Link to="/contact#who-to-contact" className="ambros-btn ambros-btn--line w-full">
                <span>Every island desk</span>
              </Link>
            </div>
          </section>
        </div>
      </div>

      {related.length > 0 ? (
        <section
          className="border-t border-line py-10 sm:py-14"
          aria-labelledby="brand-related-title"
          data-testid="brand-related"
        >
          <div className="ambros-wrap">
            <div className="b-div-head">
              <h2 id="brand-related-title" className="h3 m-0">
                More from {divisionName}
              </h2>
              {otherDivisionBrands > related.length ? (
                <Link to={divisionHref} className="text-link text-link--cta shrink-0">
                  <span>All {division?.brand_count}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
            <ul className="bd-related">
              {related.map((item) => {
                const caption = item.supplier_name?.trim() || brandProduct(item)?.type;
                return (
                  <li key={item.slug}>
                    <Link
                      to={brandPath(item.slug)}
                      className="bd-related-card"
                      data-testid={`brand-related-${item.slug}`}
                    >
                      <BrandPlate name={item.name} logo={item.logo_media} size="card">
                        {caption ? <small>{caption}</small> : null}
                      </BrandPlate>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      ) : null}
    </article>
  );
}
