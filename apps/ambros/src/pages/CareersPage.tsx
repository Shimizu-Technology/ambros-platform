import { useEffect, useState } from "react";
import { RichText } from "@ambros/rich-text";
import { Link } from "react-router-dom";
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
import { ChipRow } from "../components/ChipRow";
import { EqualOpportunityNotice } from "../components/EqualOpportunityNotice";
import { usePageSearchParams } from "../lib/pageSearchParams";
import { usePageTitle } from "../lib/pageTitle";

const BRANCH_FILTER_CHIPS = [
  { slug: "", label: "All islands" },
  ...OCEANIA_HUB_LINKS.map((hub) => ({ slug: hub.slug, label: hub.label })),
] as const;

type JobsLoadState =
  | { status: "loading" }
  | { status: "ready"; jobs: PublicJobSummary[]; departments: string[] }
  | { status: "error"; message: string };

// Keep qualifications in the posting's own words, including any limits or exceptions.
function QualificationList({ text }: { text?: string | null }) {
  const items = text
    // A period after an initial or title is part of the qualification (e.g. U.S. Citizen).
    ?.split(/[\n;]+|(?<=\.)(?<!\b(?:[A-Za-z]|Mr|Mrs|Ms|Dr|No|St|Inc|Ltd)\.)\s+(?=[A-Z])/)
    .map((item) => item.trim().replace(/^[-•*]\s+/, ""))
    .filter(Boolean)
    .slice(0, 3);
  if (!items?.length) return null;
  return (
    <ul
      aria-label="Qualifications"
      className="list-disc pl-5 text-[15px] leading-relaxed text-ink-2 [overflow-wrap:anywhere]"
    >
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

function deriveDepartments(jobs: PublicJobSummary[], activeBranch: string): string[] {
  const scoped = activeBranch ? jobs.filter((job) => job.branch.slug === activeBranch) : jobs;
  return Array.from(
    new Set(scoped.map((job) => job.department?.trim() ?? "").filter((dept) => dept.length > 0)),
  ).sort((a, b) => a.localeCompare(b));
}

function filterInitialJobs(
  jobs: PublicJobSummary[],
  activeBranch: string,
  activeDepartment: string,
): PublicJobSummary[] {
  const deptLower = activeDepartment.toLowerCase();
  return jobs.filter((job) => {
    if (activeBranch && job.branch.slug !== activeBranch) return false;
    if (deptLower && (job.department?.trim().toLowerCase() ?? "") !== deptLower) return false;
    return true;
  });
}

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
  const { ready, searchParams, latest, setSearchParams } = usePageSearchParams();
  const activeBranch = (searchParams.get("branch") ?? "").trim().toLowerCase();
  const activeDepartment = (searchParams.get("department") ?? "").trim();
  usePageTitle("Careers");

  const [state, setState] = useState<JobsLoadState>(() => {
    if (initialJobs) {
      return {
        status: "ready",
        jobs: filterInitialJobs(initialJobs, activeBranch, activeDepartment),
        departments: deriveDepartments(initialJobs, activeBranch),
      };
    }
    if (skipRemoteFetch) {
      return { status: "ready", jobs: [], departments: [] };
    }
    return { status: "loading" };
  });
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (initialJobs) {
      setState({
        status: "ready",
        jobs: filterInitialJobs(initialJobs, activeBranch, activeDepartment),
        departments: deriveDepartments(initialJobs, activeBranch),
      });
      return;
    }

    if (skipRemoteFetch) {
      setState({ status: "ready", jobs: [], departments: [] });
      return;
    }
    if (!ready) return;

    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void fetchPublicJobs({
      branchSlug: activeBranch || null,
      department: activeDepartment || null,
      baseUrl: apiBaseUrl,
      signal: controller.signal,
    }).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setState({ status: "ready", jobs: result.jobs, departments: result.departments });
      } else {
        setState({ status: "error", message: result.message || CAREERS_UNAVAILABLE_MESSAGE });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [ready, activeBranch, activeDepartment, apiBaseUrl, skipRemoteFetch, initialJobs, retryCount]);

  function handleSelectBranch(slug: string) {
    const next = latest();
    if (!slug) {
      next.delete("branch");
    } else {
      next.set("branch", slug);
    }
    setSearchParams(next);
  }

  function handleSelectDepartment(department: string) {
    const next = latest();
    if (!department) {
      next.delete("department");
    } else {
      next.set("department", department);
    }
    setSearchParams(next);
  }

  function handleClearFilters() {
    setSearchParams(new URLSearchParams());
  }

  const availableDepartments =
    state.status === "ready"
      ? Array.from(
          new Set(
            activeDepartment &&
              !state.departments.some(
                (dept) => dept.toLowerCase() === activeDepartment.toLowerCase(),
              )
              ? [...state.departments, activeDepartment]
              : state.departments,
          ),
        )
      : [];

  return (
    <div>
      {/* High-Contrast Header Band */}
      <section aria-labelledby="careers-page-heading" className="page-band text-ink">
        <div className="ambros-wrap grid gap-4">
          <p
            className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
            style={{ color: "var(--red-ink)" }}
          >
            Careers · Guam, Saipan, Palau &amp; American Samoa
          </p>
          <h1
            id="careers-page-heading"
            className="ambros-display m-0 text-[clamp(2.4rem,6vw,4.6rem)] font-bold uppercase leading-[0.92] text-ink"
          >
            Join the Ambros family.
          </h1>
          <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-ink-2">
            Apply online from your phone in minutes without creating an account, or download the
            official printable PDF application for any open position to drop off in person.
          </p>
        </div>
      </section>

      {/* Island and division filters */}
      <div className="border-b" style={{ borderColor: "var(--ambros-hairline)" }}>
        <div className="ambros-wrap py-4 space-y-2.5">
          <ChipRow wrap label="Filter open positions by island">
            {BRANCH_FILTER_CHIPS.map((chip) => {
              const selected = activeBranch === chip.slug;
              return (
                <button
                  key={chip.slug || "all"}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectBranch(chip.slug)}
                  className={`ambros-display ambros-press inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-[10px] border px-4 py-2 text-[14px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    selected
                      ? "border-ink bg-ink text-white"
                      : "border-ink/20 bg-paper-2 text-ink hover:border-ink"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </ChipRow>

          {availableDepartments.length > 0 && (
            <ChipRow
              wrap={availableDepartments.length <= 4}
              label="Filter open positions by division"
              activeKey={activeDepartment}
            >
              <button
                type="button"
                aria-pressed={activeDepartment === ""}
                onClick={() => handleSelectDepartment("")}
                className={`ambros-display ambros-press inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-[10px] border px-3.5 py-1.5 text-[12.5px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                  activeDepartment === ""
                    ? "border-red-ink bg-red-ink text-white"
                    : "border-ink/15 bg-mat text-ink-2 hover:border-ink"
                }`}
              >
                All divisions
              </button>
              {availableDepartments.map((department) => {
                const selected = activeDepartment.toLowerCase() === department.toLowerCase();
                return (
                  <button
                    key={department}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectDepartment(department)}
                    className={`ambros-display ambros-press inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-[10px] border px-3.5 py-1.5 text-[12.5px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                      selected
                        ? "border-red-ink bg-red-ink text-white"
                        : "border-ink/15 bg-mat text-ink-2 hover:border-ink"
                    }`}
                  >
                    {department}
                  </button>
                );
              })}
            </ChipRow>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="ambros-wrap py-10 sm:py-14 space-y-10">
        {state.status === "loading" && (
          <section
            aria-label="Loading open positions"
            aria-busy="true"
            data-testid="careers-loading-state"
            role="status"
            aria-live="polite"
            className="grid grid-cols-1 gap-6 md:grid-cols-2"
          >
            {[0, 1].map((item) => (
              <div
                key={item}
                className="rounded-[10px] border border-line bg-paper-2 p-6 space-y-4"
              >
                <div className="h-4 w-32 animate-pulse bg-line" />
                <div className="h-7 w-3/4 animate-pulse bg-line" />
                <div className="h-16 w-full animate-pulse bg-mat" />
                <div className="h-11 w-48 animate-pulse bg-line" />
              </div>
            ))}
          </section>
        )}

        {state.status === "error" && (
          <div
            role="alert"
            data-testid="careers-error-state"
            className="rounded-[10px] border border-red/30 bg-paper-2 p-6 sm:p-8 space-y-4"
          >
            <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
              {state.message}
            </h2>
            <p className="m-0 text-[15.5px] leading-[1.6] text-ink-2">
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
            className="rounded-[10px] border border-line bg-paper-2 p-8 sm:p-10 text-center space-y-4"
          >
            <Briefcase className="mx-auto h-8 w-8 text-ink-2" aria-hidden="true" />
            <h2 className="ambros-display m-0 text-[24px] font-bold uppercase text-ink">
              No open positions right now
            </h2>
            <p className="mx-auto m-0 max-w-[54ch] text-[15.5px] leading-[1.6] text-ink-2">
              {activeBranch || activeDepartment
                ? "There are no open postings matching your selected island or division filter today. Reset filters to see openings at all four island companies or reach out with a general inquiry."
                : "There are no open positions posted today. Check back soon as new warehouse, delivery, sales, and office roles open in Guam, Saipan, Palau and American Samoa."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {activeBranch || activeDepartment ? (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]"
                >
                  View all openings
                </button>
              ) : null}
              <Link
                to="/contact?door=general#inquiry-form"
                className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]"
              >
                Contact our team
              </Link>
            </div>
          </div>
        )}

        {state.status === "ready" && state.jobs.length > 0 && (
          <section aria-labelledby="open-roles-heading" className="space-y-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="open-roles-heading"
                className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-none text-ink"
              >
                Open positions
              </h2>
              <span className="text-[14px] text-ink-2 tabular-nums">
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
                    className="flex min-w-0 flex-col justify-between rounded-[10px] border border-ink/15 bg-mat p-6 space-y-5"
                  >
                    <div className="grid min-w-0 gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="ambros-display rounded-full px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-white"
                          style={{ backgroundColor: "var(--red-ink)" }}
                        >
                          {job.branch.name}
                        </span>
                        <span className="ambros-display rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink">
                          {EMPLOYMENT_TYPE_LABELS[job.employment_type] ?? job.employment_type}
                        </span>
                        {job.department && (
                          <span className="inline-flex items-center gap-1 text-[13px] text-ink-2">
                            <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{job.department}</span>
                          </span>
                        )}
                      </div>

                      <h3 className="ambros-display m-0 text-[clamp(1.5rem,2.6vw,2rem)] font-bold uppercase leading-[1.02] text-ink [overflow-wrap:anywhere]">
                        {job.title}
                      </h3>

                      {job.location_label && (
                        <p className="m-0 inline-flex items-center gap-1.5 text-[14px] text-ink-2">
                          <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{job.location_label}</span>
                        </p>
                      )}

                      <p className="m-0 text-[15px] leading-[1.6] text-ink">{job.summary}</p>

                      <QualificationList text={job.qualifications} />

                      {job.compensation_note && (
                        <p className="m-0 text-[13.5px] font-semibold text-ink-2">
                          {job.compensation_note}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                      <Link
                        to={`/careers/${job.slug}/apply`}
                        className="ambros-btn ambros-btn--red h-[44px] flex-1 min-w-[160px] px-4 text-[14px]"
                      >
                        <span>Apply online</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                      <a
                        href={pdfHref}
                        download={`ambros-application-${job.slug}.pdf`}
                        data-testid={`job-pdf-link-${job.slug}`}
                        className="ambros-btn ambros-btn--line min-h-[44px] flex-1 min-w-[180px] whitespace-normal px-4 py-2 text-[13.5px] leading-snug"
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

        <section
          aria-label="Equal opportunity employer"
          className="rounded-[10px] border border-line bg-paper-2 p-6"
        >
          <EqualOpportunityNotice siteSettings={siteSettings} />
        </section>

        {/* Applicant privacy notice */}
        <section
          aria-labelledby="careers-privacy-heading"
          className="rounded-[10px] border border-line bg-paper-2 p-6 space-y-2.5"
        >
          <h2
            id="careers-privacy-heading"
            className="ambros-display m-0 inline-flex items-center gap-2 text-[15px] font-bold uppercase tracking-[0.14em] text-ink"
          >
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: "var(--red-ink)" }}
              aria-hidden="true"
            />
            <span>Applicant privacy &amp; data protection</span>
          </h2>
          <RichText
            markdown={siteSettings.applicant_privacy_notice}
            preset="body"
            className="rich-text text-[15px] leading-[1.6] text-ink-2"
            data-testid="careers-applicant-notice"
          />
          <p className="m-0 text-[14px]">
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] min-w-[44px] items-center font-semibold text-ink underline underline-offset-4 hover:text-red-ink"
            >
              Read our full Privacy Policy, including how long we keep applications
            </Link>
          </p>
        </section>
      </div>
    </div>
  );
}
