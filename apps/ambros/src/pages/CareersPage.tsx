import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Briefcase, Building2, Download, MapPin, ShieldCheck } from "lucide-react";
import {
  CAREERS_UNAVAILABLE_MESSAGE,
  EMPLOYMENT_TYPE_LABELS,
  fetchPublicJobs,
  resolveJobPdfHref,
  type PublicJobSummary,
} from "../lib/careers";
import { OCEANIA_HUB_LINKS } from "../lib/oceania";
import type { PublicSiteSettings } from "../lib/siteSettings";

const BRANCH_FILTER_CHIPS = [
  { slug: "", label: "All Islands" },
  ...OCEANIA_HUB_LINKS.map((hub) => ({ slug: hub.slug, label: hub.label })),
] as const;

type JobsLoadState =
  | { status: "loading" }
  | { status: "ready"; jobs: PublicJobSummary[] }
  | { status: "error"; message: string };

export interface CareersPageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialJobs?: PublicJobSummary[];
}

export function CareersPage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialJobs,
}: CareersPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeBranch = (searchParams.get("branch") ?? "").trim().toLowerCase();

  const [state, setState] = useState<JobsLoadState>(() => {
    if (initialJobs) {
      const filtered = activeBranch
        ? initialJobs.filter((job) => job.branch.slug === activeBranch)
        : initialJobs;
      return { status: "ready", jobs: filtered };
    }
    if (skipRemoteFetch) {
      return { status: "ready", jobs: [] };
    }
    return { status: "loading" };
  });
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (initialJobs) {
      const filtered = activeBranch
        ? initialJobs.filter((job) => job.branch.slug === activeBranch)
        : initialJobs;
      setState({ status: "ready", jobs: filtered });
      return;
    }

    if (skipRemoteFetch) {
      setState({ status: "ready", jobs: [] });
      return;
    }

    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void fetchPublicJobs({
      branchSlug: activeBranch || null,
      baseUrl: apiBaseUrl,
      signal: controller.signal,
    }).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setState({ status: "ready", jobs: result.jobs });
      } else {
        setState({ status: "error", message: result.message || CAREERS_UNAVAILABLE_MESSAGE });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [activeBranch, apiBaseUrl, skipRemoteFetch, initialJobs, retryCount]);

  function handleSelectBranch(slug: string) {
    if (!slug) {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ branch: slug }, { replace: true });
    }
  }

  return (
    <div className="bg-white">
      {/* High-Contrast Header Band */}
      <section
        aria-labelledby="careers-page-heading"
        className="py-12 sm:py-16 text-white"
        style={{ backgroundColor: "var(--ambros-black)" }}
      >
        <div className="ambros-wrap space-y-4">
          <p
            className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Careers · Ambros Inc. &amp; Oceania Hubs
          </p>
          <h1
            id="careers-page-heading"
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.6rem)] font-bold uppercase leading-[0.92] text-white"
          >
            Join the Ambros Family
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>
          <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-[#d8d5cf]">
            Apply online from your phone in minutes without creating an account, or download the
            official printable PDF application for any open position to drop off in person.
          </p>
        </div>
      </section>

      {/* Island Filter Bar — Single Horizontal Scroll Row (UI-01, UX-05) */}
      <div className="border-b bg-white" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="ambros-wrap py-4">
          <div
            role="group"
            aria-label="Filter open positions by island"
            data-scroll-row
            className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
          >
            {BRANCH_FILTER_CHIPS.map((chip) => {
              const selected = activeBranch === chip.slug;
              return (
                <button
                  key={chip.slug || "all"}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectBranch(chip.slug)}
                  className={`ambros-display ambros-press shrink-0 whitespace-nowrap rounded-[2px] border px-4 py-2 text-[14px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    selected
                      ? "border-[#121212] bg-[#121212] text-white"
                      : "border-[#121212]/20 bg-[#f6f5f2] text-[#121212] hover:border-[#121212]"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="ambros-wrap py-10 sm:py-14 space-y-10">
        {state.status === "loading" && (
          <section
            aria-label="Loading open positions"
            data-testid="careers-loading-state"
            role="status"
            aria-live="polite"
            className="grid grid-cols-1 gap-6 md:grid-cols-2"
          >
            {[0, 1].map((item) => (
              <div
                key={item}
                className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-4"
              >
                <div className="h-4 w-32 animate-pulse bg-[#e4e2dd]" />
                <div className="h-7 w-3/4 animate-pulse bg-[#e4e2dd]" />
                <div className="h-16 w-full animate-pulse bg-white" />
                <div className="h-11 w-48 animate-pulse bg-[#e4e2dd]" />
              </div>
            ))}
          </section>
        )}

        {state.status === "error" && (
          <div
            role="alert"
            data-testid="careers-error-state"
            className="rounded-[2px] border border-[#e22526]/30 bg-[#f6f5f2] p-6 sm:p-8 space-y-4"
          >
            <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-[#121212]">
              {state.message}
            </h2>
            <p className="m-0 text-[15.5px] leading-[1.6] text-[#45433f]">
              We could not load current openings right now. Please retry or check back shortly.
            </p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]"
            >
              Retry
            </button>
          </div>
        )}

        {state.status === "ready" && state.jobs.length === 0 && (
          <div
            data-testid="careers-empty-state"
            className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-8 sm:p-10 text-center space-y-4"
          >
            <Briefcase className="mx-auto h-8 w-8 text-[#5f5c57]" aria-hidden="true" />
            <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-[#121212]">
              No Open Positions Right Now
            </h2>
            <p className="mx-auto m-0 max-w-[54ch] text-[15.5px] leading-[1.6] text-[#45433f]">
              {activeBranch
                ? "There are no open postings listed for this island hub today. Check all Oceania locations or reach out with a general inquiry."
                : "There are no open positions posted today. Check back soon as new warehouse, delivery, sales, and office roles open across Oceania."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {activeBranch ? (
                <button
                  type="button"
                  onClick={() => handleSelectBranch("")}
                  className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]"
                >
                  View All Islands
                </button>
              ) : null}
              <Link
                to="/contact?door=general"
                className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]"
              >
                Contact Our Team
              </Link>
            </div>
          </div>
        )}

        {state.status === "ready" && state.jobs.length > 0 && (
          <section aria-labelledby="open-roles-heading" className="space-y-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="open-roles-heading"
                className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-[#121212]"
              >
                Open Positions
              </h2>
              <span className="text-[14px] text-[#5f5c57] tabular-nums">
                {state.jobs.length} {state.jobs.length === 1 ? "opening" : "openings"}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {state.jobs.map((job) => {
                const pdfHref = resolveJobPdfHref(job, apiBaseUrl);
                return (
                  <article
                    key={job.slug}
                    data-testid={`job-card-${job.slug}`}
                    className="flex flex-col justify-between rounded-[2px] border border-[#121212]/15 bg-white p-6 space-y-5"
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="ambros-display rounded-[2px] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-white"
                          style={{ backgroundColor: "var(--ambros-crimson)" }}
                        >
                          {job.branch.name}
                        </span>
                        <span className="ambros-display rounded-[2px] bg-[#f6f5f2] px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#121212]">
                          {EMPLOYMENT_TYPE_LABELS[job.employment_type] ?? job.employment_type}
                        </span>
                        {job.department && (
                          <span className="inline-flex items-center gap-1 text-[13px] text-[#5f5c57]">
                            <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{job.department}</span>
                          </span>
                        )}
                      </div>

                      <h3 className="ambros-display m-0 text-[clamp(1.5rem,2.6vw,2rem)] font-bold uppercase leading-[1.02] text-[#121212]">
                        {job.title}
                      </h3>

                      {job.location_label && (
                        <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-[#5f5c57]">
                          <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{job.location_label}</span>
                        </p>
                      )}

                      <p className="m-0 text-[15px] leading-[1.6] text-[#2a2927]">{job.summary}</p>

                      {job.compensation_note && (
                        <p className="m-0 text-[13.5px] font-semibold text-[#45433f]">
                          {job.compensation_note}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-[#e4e2dd] pt-4">
                      <Link
                        to={`/careers/${job.slug}/apply`}
                        className="ambros-btn ambros-btn--red h-[44px] flex-1 min-w-[160px] px-4 text-[14px]"
                      >
                        <span>Apply Online</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                      <a
                        href={pdfHref}
                        download={`ambros-application-${job.slug}.pdf`}
                        data-testid={`job-pdf-link-${job.slug}`}
                        className="ambros-btn ambros-btn--line h-[44px] flex-1 min-w-[180px] px-4 text-[13.5px]"
                      >
                        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Download PDF Application</span>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Applicant Privacy Notice */}
        <section
          aria-labelledby="careers-privacy-heading"
          className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-2.5"
        >
          <h2
            id="careers-privacy-heading"
            className="ambros-display m-0 inline-flex items-center gap-2 text-[15px] font-bold uppercase tracking-[0.14em] text-[#121212]"
          >
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: "var(--ambros-crimson)" }}
              aria-hidden="true"
            />
            <span>Applicant Privacy &amp; Data Protection</span>
          </h2>
          <p className="m-0 text-[15px] leading-[1.6] text-[#45433f]">
            {siteSettings.applicant_privacy_notice}
          </p>
          <p className="m-0 text-[14px]">
            <Link
              to="/privacy"
              className="font-semibold text-[#121212] underline underline-offset-4 hover:text-[#e22526]"
            >
              Read our full Privacy &amp; 12-Month Retention Notice
            </Link>
          </p>
        </section>
      </div>
    </div>
  );
}
