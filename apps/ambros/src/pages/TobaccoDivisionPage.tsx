import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { TOBACCO_STATUTORY_NOTICE, fetchPublicBrands, type PublicBrandItem } from "../lib/brands";
import { applyNoindex } from "../lib/noindex";
import { applyDocumentOgMeta } from "../lib/ogMeta";

export interface TobaccoDivisionPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialManufacturers?: PublicBrandItem[];
}

/**
 * Spec v8 §4.0: tobacco stays text-only but ungated. Manufacturer corporate names as plain
 * text, the statutory Guam 21+ sale notice, and no logos, pack shots, flavors or OG image.
 * The rule comes from tobacco advertising law (21 CFR 1140, Guam 11 GCA Ch. 6), not an age check.
 */
export function TobaccoDivisionPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialManufacturers,
}: TobaccoDivisionPageProps) {
  const [manufacturers, setManufacturers] = useState<PublicBrandItem[]>(initialManufacturers ?? []);
  const [notice, setNotice] = useState<string>(TOBACCO_STATUTORY_NOTICE);
  const [loading, setLoading] = useState(!initialManufacturers && !skipRemoteFetch);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Tobacco page metadata: statutory description and ZERO og:image.
  useEffect(() => {
    return applyDocumentOgMeta({
      title: "Tobacco Division · Ambros Inc.",
      description: `${TOBACCO_STATUTORY_NOTICE} 21+ only.`,
      ogImage: null,
    });
  }, []);

  // Tobacco stays out of search (AGENTS.md rule 3), production included.
  useEffect(() => applyNoindex(document), []);

  // Corporate manufacturer names only (the API never sends tobacco imagery).
  useEffect(() => {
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
  }, [apiBaseUrl, skipRemoteFetch, initialManufacturers, retryCount]);

  return (
    <div data-testid="tobacco-corporate-page">
      <section className="page-band text-ink">
        <div className="ambros-wrap space-y-4">
          <Link to="/brands" className="back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All brands</span>
          </Link>

          <p
            className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--red-ink)" }}
          >
            Corporate distribution directory
          </p>
          <h1 className="ambros-display m-0 text-[clamp(2.2rem,5.2vw,4.1rem)] font-bold uppercase leading-[0.94] text-ink">
            Tobacco division.
          </h1>
          <p className="m-0 max-w-[62ch] text-[16px] leading-[1.6] text-ink-2">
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
          className="flex items-start gap-3 border-l-4 border-red py-1 pl-4"
        >
          <ShieldAlert
            className="mt-0.5 h-5 w-5 shrink-0"
            style={{ color: "var(--red-ink)" }}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-ink">
              Statutory notice
            </p>
            <p className="m-0 text-[15px] leading-[1.55] text-ink">{notice}</p>
          </div>
        </div>

        {/* Plain-text corporate manufacturers list — strictly ZERO <img> tags */}
        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3" data-testid="tobacco-loading">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-14 w-full animate-pulse rounded-[10px] border border-line bg-paper-2"
              />
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            data-testid="tobacco-error"
            className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-red/30 bg-paper-2 p-6"
          >
            <p className="m-0 font-semibold text-ink">{error}</p>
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
            className="rounded-[10px] border border-line bg-paper-2 p-8 text-center"
          >
            <p className="ambros-display m-0 text-[20px] font-bold uppercase text-ink">
              No corporate tobacco listings published
            </p>
            <p className="mt-2 mb-0 text-[15px] text-ink-2">
              Licensed trade accounts may contact Ambros Inc. directly for wholesale inquiries.
            </p>
          </div>
        ) : (
          <section aria-labelledby="tobacco-mfr-heading" className="space-y-4">
            <h2
              id="tobacco-mfr-heading"
              className="ambros-display m-0 text-[22px] font-bold uppercase text-ink"
            >
              Represented corporate manufacturers
            </h2>
            <ul
              data-testid="tobacco-manufacturers-list"
              className="m-0 divide-y divide-line rounded-[10px] border border-line bg-mat p-0 list-none"
            >
              {manufacturers.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <span className="text-[16px] font-semibold text-ink">
                    {item.corporate_name || item.supplier_name || item.name}
                  </span>
                  <span className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                    Corporate only
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[16px] text-ink">
              Licensed accounts can call{" "}
              <a className="underline" href="tel:+16714771826">
                (671) 477-1826
              </a>{" "}
              and{" "}
              <Link className="underline" to="/contact#who-to-contact">
                ask the operator for tobacco trade inquiries
              </Link>
              .
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
