import { useEffect, useMemo, useState } from "react";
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
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_PASSED_EVENT,
  AMBROS_AGE_GATE_CONFIG,
  attachAgeGate,
  readAgeGateCookie,
  type AgeGateConfig,
  type AgeGateState,
} from "@ambros/age-gate";
import {
  TOBACCO_STATUTORY_NOTICE,
  ensureAgeGateStyles,
  fetchPublicBrandDetail,
  isSafeExternalHttpsUrl,
  upsertMetaTag,
  type PublicBrandDetailResponse,
} from "../lib/brands";
import type { PublicSiteSettings } from "../lib/siteSettings";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

export interface BrandDetailPageProps {
  siteSettings: PublicSiteSettings;
  slugOverride?: string;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBrandDetail?: PublicBrandDetailResponse | null;
}

export function BrandDetailPage({
  siteSettings,
  slugOverride,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBrandDetail,
}: BrandDetailPageProps) {
  const params = useParams<{ slug?: string; slugOrCategory?: string }>();
  const slug = (slugOverride ?? params.slug ?? params.slugOrCategory ?? "").trim().toLowerCase();

  const gateConfig = useMemo<AgeGateConfig>(
    () => ({
      ...AMBROS_AGE_GATE_CONFIG,
      copyVersion: siteSettings.age_gate_copy_version,
      isPreview: IS_PREVIEW,
      subtitle: "You must be 21 or older to view this regulated brand.",
      lockoutLinks: [{ label: "Return to Brand Portfolio", href: "/brands" }],
    }),
    [siteSettings.age_gate_copy_version],
  );

  const [detail, setDetail] = useState<PublicBrandDetailResponse | null>(
    initialBrandDetail ?? null,
  );
  const [loading, setLoading] = useState(!initialBrandDetail);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [ageGateState, setAgeGateState] = useState<AgeGateState>(() =>
    typeof document !== "undefined"
      ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
      : "pending",
  );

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
  const isBlockedByGate = requiresAgeGate && ageGateState !== "ok";

  // Update document title & OG metadata and restore previous values cleanly on unmount
  useEffect(() => {
    if (!detail || typeof document === "undefined") return;
    const previousTitle = document.title;
    const title = detail.og.og_title || detail.og.title;
    const description = detail.og.og_description || detail.og.description;
    const ogImage = detail.brand.is_tobacco_corporate_only
      ? null
      : (detail.og.og_image ?? detail.og.image_url ?? null);

    document.title = title;
    const restoreDesc = upsertMetaTag(
      'meta[name="description"]',
      "name",
      "description",
      description,
    );
    const restoreOgTitle = upsertMetaTag(
      'meta[property="og:title"]',
      "property",
      "og:title",
      title,
    );
    const restoreOgDesc = upsertMetaTag(
      'meta[property="og:description"]',
      "property",
      "og:description",
      description,
    );
    const restoreOgImg = upsertMetaTag(
      'meta[property="og:image"]',
      "property",
      "og:image",
      ogImage,
    );

    return () => {
      document.title = previousTitle;
      restoreDesc();
      restoreOgTitle();
      restoreOgDesc();
      restoreOgImg();
    };
  }, [detail]);

  // Mount/unmount shared @ambros/age-gate overlay + #app inert
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const appRootId = gateConfig.appRootId ?? "app";
    const clearGateDom = () => {
      const existingGate = document.getElementById("age-gate");
      if (existingGate) existingGate.remove();
      const appRoot = document.getElementById(appRootId);
      if (appRoot) appRoot.removeAttribute("inert");
    };

    const currentCookieState = readAgeGateCookie(
      gateConfig.cookieName,
      gateConfig.copyVersion,
      document,
    );
    if (currentCookieState !== ageGateState) {
      setAgeGateState(currentCookieState);
    }

    if (!requiresAgeGate || currentCookieState === "ok") {
      clearGateDom();
      return;
    }

    ensureAgeGateStyles();
    const controller = attachAgeGate(gateConfig);
    controller.open();

    const onPassed = () => {
      setAgeGateState("ok");
      clearGateDom();
    };
    const onLocked = () => {
      setAgeGateState("restricted");
    };

    window.addEventListener(AGE_GATE_PASSED_EVENT, onPassed);
    window.addEventListener(AGE_GATE_LOCKED_EVENT, onLocked);

    return () => {
      window.removeEventListener(AGE_GATE_PASSED_EVENT, onPassed);
      window.removeEventListener(AGE_GATE_LOCKED_EVENT, onLocked);
      controller.destroy();
      clearGateDom();
    };
  }, [requiresAgeGate, ageGateState, gateConfig]);

  if (isBlockedByGate) {
    return (
      <section
        data-testid="brand-detail-gated-placeholder"
        aria-label="Age verification required"
        className="ambros-wrap py-20 text-center"
      >
        <p className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
          {siteSettings.responsible_drinking_notice}
        </p>
        <p className="mt-3 mb-0 text-[16px] text-[#5f5c57]">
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
        <div className="h-6 w-40 animate-pulse bg-[#f6f5f2]" />
        <div className="h-12 w-2/3 animate-pulse bg-[#f6f5f2]" />
        <div className="h-44 w-full animate-pulse bg-[#f6f5f2]" />
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="ambros-wrap py-16" data-testid="brand-detail-not-found">
        <div className="max-w-xl rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-8 space-y-4">
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-[#121212]">
            Brand Not Found<span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="m-0 text-[15.5px] text-[#5f5c57]">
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
          className="max-w-xl rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-8 space-y-4"
        >
          <h1 className="ambros-display m-0 text-[2rem] font-bold uppercase text-[#121212]">
            Unable to Load Brand
          </h1>
          <p className="m-0 text-[15.5px] text-[#5f5c57]">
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
      <article data-testid="brand-detail-tobacco-corporate" className="bg-white">
        <section className="bg-[#121212] py-12 text-white sm:py-16">
          <div className="ambros-wrap space-y-4">
            <Link
              to="/brands/tobacco"
              className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#d5d2cc] no-underline hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Tobacco Division (Corporate 21+)</span>
            </Link>
            <h1 className="ambros-display m-0 text-[clamp(2.2rem,5vw,4rem)] font-bold uppercase leading-[0.94] text-white">
              {brand.supplier_name || brand.name}
            </h1>
          </div>
        </section>

        <div className="ambros-wrap py-10 sm:py-14 space-y-6">
          <div
            role="note"
            className="flex items-start gap-3 rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] p-5"
          >
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0"
              style={{ color: "var(--ambros-crimson)" }}
              aria-hidden="true"
            />
            <p className="m-0 text-[15px] leading-[1.55] text-[#2a2927]">
              {brand.statutory_notice || TOBACCO_STATUTORY_NOTICE}
            </p>
          </div>

          {territories.length > 0 && (
            <div className="space-y-2">
              <h2 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                Distribution Territories
              </h2>
              <div className="flex flex-wrap gap-2">
                {territories.map((t) => (
                  <Link
                    key={t.slug}
                    to={`/oceania/${t.slug}`}
                    className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] px-3 py-1.5 text-[14px] font-semibold text-[#121212] no-underline hover:border-[#121212]"
                  >
                    {t.name}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </article>
    );
  }

  const safeExternalUrl = isSafeExternalHttpsUrl(brand.external_url) ? brand.external_url : null;

  return (
    <article data-testid="brand-detail-content" className="bg-white">
      <section className="bg-[#121212] py-12 text-white sm:py-16">
        <div className="ambros-wrap space-y-5">
          <Link
            to="/brands"
            className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#d5d2cc] no-underline hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Brand Divisions</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to={`/brands/${brand.category_slug}`}
              className="ambros-display rounded-[2px] bg-white/15 px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white no-underline hover:bg-white/25"
            >
              {brand.category_name}
            </Link>
            {brand.age_gate_21 ? (
              <span className="ambros-display inline-flex items-center gap-1.5 rounded-[2px] bg-[#e22526] px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>21+ · Enjoy Responsibly</span>
              </span>
            ) : (
              <span className="ambros-display rounded-[2px] bg-white/10 px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-[#d5d2cc]">
                Open Portfolio
              </span>
            )}
            {brand.is_new_arrival && (
              <span className="ambros-display inline-flex items-center gap-1 rounded-[2px] bg-white px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                <Sparkles className="h-3.5 w-3.5 text-[#e22526]" aria-hidden="true" />
                <span>New Arrival</span>
              </span>
            )}
          </div>

          <h1 className="ambros-display m-0 text-[clamp(2.3rem,5.6vw,4.5rem)] font-bold uppercase leading-[0.94] text-white">
            {brand.name}
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>

          {brand.supplier_name && (
            <p className="m-0 text-[15.5px] text-[#d5d2cc]">Partner: {brand.supplier_name}</p>
          )}
        </div>
      </section>

      <div className="ambros-wrap py-10 sm:py-14">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
          <div className="space-y-6">
            {brand.hero_media?.url && (
              <div className="overflow-hidden rounded-[2px] border border-[#121212]/15 bg-[#121212]">
                <img
                  src={brand.hero_media.url}
                  alt={brand.hero_media.alt_text}
                  className="max-h-[420px] w-full object-cover"
                />
              </div>
            )}

            {brand.logo_media?.url && (
              <div className="inline-flex items-center rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-4">
                <img
                  src={brand.logo_media.url}
                  alt={brand.logo_media.alt_text}
                  className="max-h-20 w-auto object-contain"
                />
              </div>
            )}

            {brand.summary && (
              <div className="space-y-2">
                <h2 className="ambros-display m-0 text-[1.5rem] font-bold uppercase text-[#121212]">
                  Overview
                </h2>
                <p className="m-0 text-[16.5px] leading-[1.65] text-[#2a2927]">{brand.summary}</p>
              </div>
            )}

            {brand.tasting_notes && (
              <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-2">
                <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-[#121212]">
                  Profile &amp; Notes
                </h2>
                <p className="m-0 text-[15.5px] leading-[1.6] text-[#2a2927]">
                  {brand.tasting_notes}
                </p>
              </div>
            )}
          </div>

          <aside className="space-y-5">
            <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-5">
              <h2 className="ambros-display m-0 text-[1.25rem] font-bold uppercase text-[#121212]">
                Oceania Availability
              </h2>

              {territories.length > 0 ? (
                <div className="space-y-2">
                  <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Island Hubs</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {territories.map((t) => (
                      <Link
                        key={t.slug}
                        to={`/oceania/${t.slug}`}
                        className="rounded-[2px] border border-[#121212]/20 bg-white px-3 py-1.5 text-[13.5px] font-semibold text-[#121212] no-underline hover:border-[#121212]"
                      >
                        {t.name}
                      </Link>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="m-0 text-[14.5px] text-[#5f5c57]">
                  Contact our Harmon HQ wholesale desk for island territory availability.
                </p>
              )}

              {serviceMarkets.length > 0 && (
                <div className="space-y-2">
                  <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Markets</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {serviceMarkets.map((m) => (
                      <span
                        key={m.id}
                        className="rounded-[2px] border border-[#e4e2dd] bg-white px-2.5 py-1 text-[13px] font-medium text-[#2a2927]"
                      >
                        {m.name}
                      </span>
                    ))}
                  </div>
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
