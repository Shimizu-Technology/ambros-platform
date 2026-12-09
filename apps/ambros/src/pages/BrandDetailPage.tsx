import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Globe,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  TOBACCO_STATUTORY_NOTICE,
  fetchPublicBrandDetail,
  isSafeExternalHttpsUrl,
  type PublicBrandDetailResponse,
} from "../lib/brands";
import { applyDocumentOgMeta, resolveNeutral21PlusOgImageUrl } from "../lib/ogMeta";
import type { PublicSiteSettings } from "../lib/siteSettings";
import { useAgeGate } from "../lib/useAgeGate";
import { useContactDesks, type PublicContactDesk } from "../lib/contactDesks";
import { DeskDirectoryNotice, DivisionDesks } from "../components/ContactDeskDirectory";
import { ChipRow } from "../components/ChipRow";

const BRAND_DETAIL_LOCKOUT_LINKS = [
  { label: "Return to Brand Portfolio", href: "/brands" },
  // The text-only desk directory is an open page, so it stays reachable from the gate.
  { label: "Who to contact", href: "/contact#who-to-contact" },
];

export interface BrandDetailPageProps {
  siteSettings: PublicSiteSettings;
  slugOverride?: string;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBrandDetail?: PublicBrandDetailResponse | null;
  initialContactDesks?: PublicContactDesk[];
}

export function BrandDetailPage({
  siteSettings,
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

  // Compliance invariant (un-prerendered route safety):
  // MUST start gated while loading until API confirms age_gate_21 === false (or 404/error).
  const requiresAgeGate = loading || detail?.brand.age_gate_21 === true;
  const { ageGateState } = useAgeGate({
    active: requiresAgeGate,
    copyVersion: siteSettings.age_gate_copy_version,
    subtitle: "You must be 21 or older to view this regulated brand.",
    lockoutLinks: BRAND_DETAIL_LOCKOUT_LINKS,
  });
  const isBlockedByGate = requiresAgeGate && ageGateState !== "ok";

  // Update document title & OG metadata and restore previous values cleanly on unmount
  useEffect(() => {
    if (!detail) return;
    const title = detail.og.og_title || detail.og.title;
    const description = detail.og.og_description || detail.og.description;
    const ogImage = detail.brand.is_tobacco_corporate_only
      ? null
      : detail.brand.age_gate_21
        ? resolveNeutral21PlusOgImageUrl()
        : (detail.og.og_image ?? detail.og.image_url ?? null);

    return applyDocumentOgMeta({ title, description, ogImage });
  }, [detail]);

  if (isBlockedByGate) {
    return (
      <section
        data-testid="brand-detail-gated-placeholder"
        aria-label="Age verification required"
        className="ambros-wrap py-20 text-center"
      >
        <p className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.16em] text-ink-2">
          {siteSettings.responsible_drinking_notice}
        </p>
        <p className="mt-3 mb-0 text-[16px] text-ink-2">
          Checking age eligibility before displaying brand details.
        </p>
      </section>
    );
  }

  if (loading) {
    return (
      <section
        data-testid="brand-detail-loading"
        className="ambros-wrap py-16 space-y-4"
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
      <section className="ambros-wrap py-16" data-testid="brand-detail-not-found">
        <div className="max-w-xl rounded-[10px] border border-line bg-paper-2 p-8 space-y-4">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Brand Not Found.
          </h1>
          <p className="m-0 text-[15.5px] text-ink-2">
            We could not find that brand in the Ambros Inc. portfolio. Browse all seven divisions
            below.
          </p>
          <Link to="/brands" className="ambros-btn ambros-btn--red">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Brand Portfolio</span>
          </Link>
        </div>
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section className="ambros-wrap py-16" data-testid="brand-detail-error">
        <div
          role="alert"
          className="max-w-xl rounded-[10px] border border-red/30 bg-paper-2 p-8 space-y-4"
        >
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-ink">
            Unable to Load Brand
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
              <span>Back to Brand Portfolio</span>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const { brand, territories, service_markets: serviceMarkets } = detail;

  // Tobacco corporate-only detail: strictly plain text + Guam 11 GCA Ch. 6 notice, ZERO imagery
  if (brand.is_tobacco_corporate_only) {
    return (
      <article data-testid="brand-detail-tobacco-corporate">
        <section className="py-12 text-ink border-b border-line sm:py-16">
          <div className="ambros-wrap space-y-4">
            <Link
              to="/brands/tobacco"
              className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink-2 no-underline hover:text-red-ink"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Tobacco Division (Corporate 21+)</span>
            </Link>
            <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,4rem)] font-bold uppercase leading-[0.94] text-ink">
              {brand.corporate_name || brand.supplier_name || brand.name}
            </h1>
          </div>
        </section>

        <div className="ambros-wrap py-10 sm:py-14 space-y-6">
          <div
            role="note"
            className="flex items-start gap-3 rounded-[10px] border-l-4 border-red bg-paper-2 p-5"
          >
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
                Distribution Territories
              </h2>
              <ChipRow label="Distribution territories" testId="tobacco-territories">
                {territories.map((t) => (
                  <Link
                    key={t.slug}
                    to={`/oceania/${t.slug}`}
                    className="rounded-[10px] border border-line bg-paper-2 px-3 text-[14px] font-semibold text-ink no-underline hover:border-ink"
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

  return (
    <article data-testid="brand-detail-content">
      <section className="py-12 text-ink border-b border-line sm:py-16">
        <div className="ambros-wrap space-y-5">
          <Link
            to="/brands"
            className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink-2 no-underline hover:text-red-ink"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Brand Divisions</span>
          </Link>

          <ChipRow label="About this brand" inset="var(--gutter)" className="chip-row--tags">
            <Link
              to={`/brands/${brand.category_slug}`}
              className="ambros-display rounded-[2px] bg-mat px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink no-underline hover:bg-paper-2"
            >
              {brand.category_name}
            </Link>
            {brand.age_gate_21 ? (
              <span className="ambros-display inline-flex items-center gap-1.5 rounded-full bg-red-ink px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>21+ · Enjoy Responsibly</span>
              </span>
            ) : (
              <span className="ambros-display rounded-[2px] bg-mat px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                Open Portfolio
              </span>
            )}
            {brand.is_new_arrival && (
              <span className="ambros-display inline-flex items-center gap-1 rounded-full bg-mat px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-[0.12em] text-ink">
                <Sparkles className="h-3.5 w-3.5 text-red-ink" aria-hidden="true" />
                <span>New Arrival</span>
              </span>
            )}
          </ChipRow>

          <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.6vw,4.5rem)] font-bold uppercase leading-[0.94] text-ink">
            {brand.name}.
          </h1>

          {brand.supplier_name && (
            <p className="m-0 text-[15.5px] text-ink-2">Partner: {brand.supplier_name}</p>
          )}
        </div>
      </section>

      <div className="ambros-wrap py-10 sm:py-14">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
          <div className="space-y-6">
            {brand.hero_media?.url && (
              <div className="overflow-hidden rounded-[2px] border border-line bg-paper-2">
                <img
                  src={brand.hero_media.url}
                  alt={brand.hero_media.alt_text}
                  className="max-h-[420px] w-full object-cover"
                />
              </div>
            )}

            {brand.logo_media?.url && (
              <div className="inline-flex items-center rounded-[10px] border border-line bg-paper-2 p-4">
                <img
                  src={brand.logo_media.url}
                  alt={brand.logo_media.alt_text}
                  className="max-h-20 w-auto object-contain"
                />
              </div>
            )}

            {brand.summary && (
              <div className="space-y-2">
                <h2 className="ambros-display m-0 text-[1.5rem] font-bold uppercase text-ink">
                  Overview
                </h2>
                <p className="m-0 text-[16.5px] leading-[1.65] text-ink">{brand.summary}</p>
              </div>
            )}

            {brand.tasting_notes && (
              <div className="rounded-[10px] border border-line bg-paper-2 p-6 space-y-2">
                <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-ink">
                  Profile &amp; Notes
                </h2>
                <p className="m-0 text-[15.5px] leading-[1.6] text-ink">{brand.tasting_notes}</p>
              </div>
            )}
          </div>

          <aside className="space-y-5">
            {brand.category_slug !== "tobacco" ? (
              <>
                <DeskDirectoryNotice state={deskState} onRetry={deskState.retry} />
                <DivisionDesks
                  desks={deskState.desks}
                  categorySlugs={[brand.category_slug]}
                  testId="brand-detail-desk"
                  headingLevel="h3"
                />
              </>
            ) : null}
            <div className="rounded-[10px] border border-line bg-paper-2 p-6 space-y-5">
              <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-ink">
                Oceania Availability
              </h2>

              {territories.length > 0 ? (
                <div className="space-y-2">
                  <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Island Hubs</span>
                  </p>
                  <ChipRow label="Island hubs" inset="24px" testId="brand-availability-hubs">
                    {territories.map((t) => (
                      <Link
                        key={t.slug}
                        to={`/oceania/${t.slug}`}
                        className="rounded-[10px] border border-ink/20 bg-mat px-3 py-1.5 text-[13.5px] font-semibold text-ink no-underline hover:border-ink"
                      >
                        {t.name}
                      </Link>
                    ))}
                  </ChipRow>
                </div>
              ) : (
                <p className="m-0 text-[14.5px] text-ink-2">
                  Contact our Harmon HQ wholesale desk for island territory availability.
                </p>
              )}

              {serviceMarkets.length > 0 && (
                <div className="space-y-2">
                  <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Markets</span>
                  </p>
                  <ChipRow label="Export markets" inset="24px" testId="brand-availability-markets">
                    {serviceMarkets.map((m) => (
                      <span
                        key={m.id}
                        className="rounded-[10px] border border-line bg-mat px-2.5 py-1 text-[13px] font-medium text-ink"
                      >
                        {m.name}
                      </span>
                    ))}
                  </ChipRow>
                </div>
              )}

              <div className="flex flex-col gap-3 pt-2">
                <Link to="/contact?door=new_account" className="ambros-btn ambros-btn--red w-full">
                  <span>Inquire About Wholesale Supply</span>
                </Link>
                {safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ambros-btn ambros-btn--line w-full"
                  >
                    <span>Official Brand Website</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </article>
  );
}
