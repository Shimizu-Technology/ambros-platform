import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ShieldAlert } from "lucide-react";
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
  fetchPublicBrands,
  upsertMetaTag,
  type PublicBrandItem,
} from "../lib/brands";
import type { PublicSiteSettings } from "../lib/siteSettings";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

export interface TobaccoDivisionPageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialManufacturers?: PublicBrandItem[];
}

export function TobaccoDivisionPage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialManufacturers,
}: TobaccoDivisionPageProps) {
  const gateConfig = useMemo<AgeGateConfig>(
    () => ({
      ...AMBROS_AGE_GATE_CONFIG,
      copyVersion: siteSettings.age_gate_copy_version,
      isPreview: IS_PREVIEW,
      subtitle:
        "You must be 21 or older to view Ambros Inc. corporate tobacco manufacturer listings.",
      lockoutLinks: [{ label: "Return to Brand Portfolio", href: "/brands" }],
    }),
    [siteSettings.age_gate_copy_version],
  );

  const [ageGateState, setAgeGateState] = useState<AgeGateState>(() =>
    typeof document !== "undefined"
      ? readAgeGateCookie(gateConfig.cookieName, gateConfig.copyVersion, document)
      : "pending",
  );
  const [manufacturers, setManufacturers] = useState<PublicBrandItem[]>(initialManufacturers ?? []);
  const [notice, setNotice] = useState<string>(TOBACCO_STATUTORY_NOTICE);
  const [loading, setLoading] = useState(!initialManufacturers && !skipRemoteFetch);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Set compliant tobacco page metadata with ZERO og:image and "21+ only." description
  useEffect(() => {
    if (typeof document === "undefined") return;
    const previousTitle = document.title;
    const title = "Tobacco Division (Corporate 21+) · Ambros Inc.";
    const description = `${TOBACCO_STATUTORY_NOTICE} 21+ only.`;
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
    const restoreOgImg = upsertMetaTag('meta[property="og:image"]', "property", "og:image", null);

    return () => {
      document.title = previousTitle;
      restoreDesc();
      restoreOgTitle();
      restoreOgDesc();
      restoreOgImg();
    };
  }, []);

  // Gate /brands/tobacco behind @ambros/age-gate opaque overlay + inert on #app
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

    if (currentCookieState === "ok") {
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
  }, [ageGateState, gateConfig]);

  // Fetch corporate-only manufacturer names only after age verification passes
  useEffect(() => {
    if (ageGateState !== "ok") return;
    if (initialManufacturers) {
      setManufacturers(initialManufacturers);
      setLoading(false);
      setError(null);
      return;
    }
    if (skipRemoteFetch) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    void fetchPublicBrands({ category: "tobacco" }, apiBaseUrl, controller.signal).then(
      (result) => {
        if (!active) return;
        if (result.status === "ok") {
          setManufacturers(result.brands);
          setNotice(result.tobaccoNotice || TOBACCO_STATUTORY_NOTICE);
        } else {
          setError(result.message);
        }
        setLoading(false);
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [ageGateState, apiBaseUrl, skipRemoteFetch, initialManufacturers, retryCount]);

  if (ageGateState !== "ok") {
    return (
      <section
        data-testid="tobacco-gated-placeholder"
        aria-label="Age verification required"
        className="ambros-wrap py-20 text-center"
      >
        <p className="ambros-display m-0 text-[14px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
          21+ Age Verification Required
        </p>
        <p className="mt-3 mb-0 text-[16px] text-[#5f5c57]">
          Verify your date of birth to view corporate tobacco manufacturer information.
        </p>
      </section>
    );
  }

  return (
    <div className="bg-white" data-testid="tobacco-corporate-page">
      <section className="bg-[#121212] py-12 text-white sm:py-16">
        <div className="ambros-wrap space-y-4">
          <Link
            to="/brands"
            className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#d5d2cc] no-underline hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Brand Portfolio</span>
          </Link>

          <p
            className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Corporate Distribution Directory · 21+ Only
          </p>
          <h1 className="ambros-display m-0 text-[clamp(2.2rem,5.2vw,4.1rem)] font-bold uppercase leading-[0.94] text-white">
            Tobacco Division<span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="m-0 max-w-[62ch] text-[16px] leading-[1.6] text-[#d5d2cc]">
            Plain-text corporate manufacturer directory for wholesale trade reference only. No
            product imagery, logos, or promotional copy are displayed.
          </p>
        </div>
      </section>

      <div className="ambros-wrap py-10 sm:py-14 space-y-8">
        {/* Statutory Guam 11 GCA Ch. 6 Notice */}
        <div
          data-testid="tobacco-statutory-notice"
          role="note"
          className="flex items-start gap-3 rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] p-5"
        >
          <ShieldAlert
            className="mt-0.5 h-5 w-5 shrink-0"
            style={{ color: "var(--ambros-crimson)" }}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-[#121212]">
              Statutory 21+ Compliance Notice
            </p>
            <p className="m-0 text-[15px] leading-[1.55] text-[#2a2927]">{notice}</p>
          </div>
        </div>

        {/* Plain-text corporate manufacturers list — strictly ZERO <img> tags */}
        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3" data-testid="tobacco-loading">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-14 w-full animate-pulse rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2]"
              />
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            data-testid="tobacco-error"
            className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-6"
          >
            <p className="m-0 font-semibold text-[#121212]">{error}</p>
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="ambros-btn ambros-btn--line"
            >
              Retry
            </button>
          </div>
        ) : manufacturers.length === 0 ? (
          <div
            data-testid="tobacco-empty"
            className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-8 text-center"
          >
            <p className="ambros-display m-0 text-[20px] font-bold uppercase text-[#121212]">
              No corporate tobacco listings published
            </p>
            <p className="mt-2 mb-0 text-[15px] text-[#5f5c57]">
              Licensed trade accounts may contact Ambros Inc. directly for wholesale inquiries.
            </p>
          </div>
        ) : (
          <section aria-labelledby="tobacco-mfr-heading" className="space-y-4">
            <h2
              id="tobacco-mfr-heading"
              className="ambros-display m-0 text-[22px] font-bold uppercase text-[#121212]"
            >
              Represented Corporate Manufacturers
            </h2>
            <ul
              data-testid="tobacco-manufacturers-list"
              className="m-0 divide-y divide-[#e4e2dd] rounded-[2px] border border-[#e4e2dd] bg-white p-0 list-none"
            >
              {manufacturers.map((item) => (
                <li
                  key={item.slug}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <span className="text-[16px] font-semibold text-[#121212]">
                    {item.supplier_name || item.name}
                  </span>
                  <span className="ambros-display rounded-[2px] bg-[#121212] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-white">
                    Corporate Only · 21+
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
