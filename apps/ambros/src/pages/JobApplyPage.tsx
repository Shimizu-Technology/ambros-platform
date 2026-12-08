import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, CheckCircle2, Download, MapPin, ShieldCheck } from "lucide-react";
import {
  CAREERS_UNAVAILABLE_MESSAGE,
  EMPLOYMENT_TYPE_LABELS,
  fetchPublicJob,
  resolveJobPdfHref,
  submitJobApplication,
  type CareerFieldDefinition,
  type PublicJobDetail,
  type SubmittedJobApplicationReceipt,
} from "../lib/careers";
import type { PublicSiteSettings } from "../lib/siteSettings";
import { loadTurnstileScript, removeTurnstileWidget, resetTurnstileWidget } from "../lib/turnstile";

const DEFAULT_TURNSTILE_SITE_KEY = (
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? ""
).trim();

const PREVIEW_MODE_LOCKED_NOTICE =
  "Preview Mode — this test submission was routed to a sandbox inbox and was NOT sent to Ambros HR/Sales.";

interface JobApplicationDraft {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  answers: Record<string, string | boolean>;
  consentAttested: boolean;
}

function getDraftStorageKey(slug: string): string {
  return `ambros_job_apply_draft_${slug}`;
}

function readDraft(slug: string): JobApplicationDraft | null {
  if (!slug || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(getDraftStorageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<JobApplicationDraft>;
    return {
      fullName: typeof parsed.fullName === "string" ? parsed.fullName : "",
      email: typeof parsed.email === "string" ? parsed.email : "",
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
      address: typeof parsed.address === "string" ? parsed.address : "",
      answers:
        parsed.answers && typeof parsed.answers === "object" && !Array.isArray(parsed.answers)
          ? (parsed.answers as Record<string, string | boolean>)
          : {},
      consentAttested: parsed.consentAttested === true,
    };
  } catch {
    return null;
  }
}

function writeDraft(slug: string, draft: JobApplicationDraft): void {
  if (!slug || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(getDraftStorageKey(slug), JSON.stringify(draft));
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

function clearDraft(slug: string): void {
  if (!slug || typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(getDraftStorageKey(slug));
  } catch {
    // Ignore storage errors
  }
}

interface FieldSectionGroup {
  section: string | null;
  fields: CareerFieldDefinition[];
}

function groupFieldsBySection(fields: CareerFieldDefinition[]): FieldSectionGroup[] {
  const hasNamedSections = fields.some((field) => Boolean(field.section?.trim()));
  if (!hasNamedSections) {
    return [{ section: null, fields }];
  }

  const groups: FieldSectionGroup[] = [];
  const indexByName = new Map<string, number>();

  for (const field of fields) {
    const sectionName = field.section?.trim() || "Additional Questions";
    const existingIdx = indexByName.get(sectionName);
    if (existingIdx !== undefined) {
      groups[existingIdx]!.fields.push(field);
    } else {
      indexByName.set(sectionName, groups.length);
      groups.push({ section: sectionName, fields: [field] });
    }
  }

  return groups;
}

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      job: PublicJobDetail;
      applicantPrivacyNotice: string;
      platformMode: string;
    }
  | { status: "not_found" }
  | { status: "error"; message: string };

export interface JobApplyPageProps {
  siteSettings: PublicSiteSettings;
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialJob?: PublicJobDetail | null;
  initialPlatformMode?: string;
  turnstileSiteKey?: string;
}

export function JobApplyPage({
  siteSettings,
  apiBaseUrl,
  skipRemoteFetch = false,
  initialJob,
  initialPlatformMode = "preview",
  turnstileSiteKey,
}: JobApplyPageProps) {
  const { slug = "" } = useParams<{ slug: string }>();
  const normalizedSlug = (slug || initialJob?.slug || "").trim().toLowerCase();
  const effectiveSiteKey = (turnstileSiteKey ?? DEFAULT_TURNSTILE_SITE_KEY).trim();

  const [state, setState] = useState<LoadState>(() => {
    if (initialJob) {
      return {
        status: "ready",
        job: initialJob,
        applicantPrivacyNotice: siteSettings.applicant_privacy_notice,
        platformMode: initialPlatformMode,
      };
    }
    if (initialJob === null) {
      return { status: "not_found" };
    }
    if (skipRemoteFetch) {
      return { status: "error", message: CAREERS_UNAVAILABLE_MESSAGE };
    }
    return { status: "loading" };
  });
  const [retryCount, setRetryCount] = useState(0);

  // Applicant contact state (restored from sessionStorage draft when present)
  const initialDraft = readDraft(normalizedSlug);
  const [fullName, setFullName] = useState(initialDraft?.fullName ?? "");
  const [email, setEmail] = useState(initialDraft?.email ?? "");
  const [phone, setPhone] = useState(initialDraft?.phone ?? "");
  const [address, setAddress] = useState(initialDraft?.address ?? "");
  const [answers, setAnswers] = useState<Record<string, string | boolean>>(
    initialDraft?.answers ?? {},
  );
  const [consentAttested, setConsentAttested] = useState(initialDraft?.consentAttested ?? false);
  const [turnstileToken, setTurnstileToken] = useState("");

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [receipt, setReceipt] = useState<SubmittedJobApplicationReceipt | null>(null);

  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const hydratedSlugRef = useRef<string>(normalizedSlug);

  // Restore saved draft when navigating directly between two different job apply pages
  useEffect(() => {
    if (hydratedSlugRef.current === normalizedSlug) return;
    hydratedSlugRef.current = normalizedSlug;
    const restored = readDraft(normalizedSlug);
    setFullName(restored?.fullName ?? "");
    setEmail(restored?.email ?? "");
    setPhone(restored?.phone ?? "");
    setAddress(restored?.address ?? "");
    setAnswers(restored?.answers ?? {});
    setConsentAttested(restored?.consentAttested ?? false);
    setTurnstileToken("");
    setReceipt(null);
    setSubmitError(null);
    setFieldErrors({});
  }, [normalizedSlug]);

  // Persist draft to sessionStorage while filling out the form (never stores single-use Turnstile token)
  useEffect(() => {
    if (!normalizedSlug || receipt) return;
    const hasContent =
      fullName.length > 0 ||
      email.length > 0 ||
      phone.length > 0 ||
      address.length > 0 ||
      consentAttested ||
      Object.keys(answers).length > 0;

    if (!hasContent) return;
    writeDraft(normalizedSlug, {
      fullName,
      email,
      phone,
      address,
      answers,
      consentAttested,
    });
  }, [normalizedSlug, fullName, email, phone, address, answers, consentAttested, receipt]);

  useEffect(() => {
    if (initialJob) {
      setState({
        status: "ready",
        job: initialJob,
        applicantPrivacyNotice: siteSettings.applicant_privacy_notice,
        platformMode: initialPlatformMode,
      });
      return;
    }
    if (initialJob === null) {
      setState({ status: "not_found" });
      return;
    }
    if (skipRemoteFetch) return;

    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void fetchPublicJob(normalizedSlug, apiBaseUrl, controller.signal).then((result) => {
      if (!active) return;
      if (result.status === "ok") {
        setState({
          status: "ready",
          job: result.job,
          applicantPrivacyNotice: result.applicantPrivacyNotice,
          platformMode: result.platformMode,
        });
      } else if (result.status === "not_found") {
        setState({ status: "not_found" });
      } else {
        setState({ status: "error", message: result.message });
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    normalizedSlug,
    apiBaseUrl,
    skipRemoteFetch,
    initialJob,
    initialPlatformMode,
    siteSettings.applicant_privacy_notice,
    retryCount,
  ]);

  // Mount Cloudflare Turnstile widget when VITE_TURNSTILE_SITE_KEY is configured
  useEffect(() => {
    if (!effectiveSiteKey || state.status !== "ready" || receipt || !turnstileRef.current) {
      return;
    }

    let active = true;
    turnstileWidgetIdRef.current = null;

    void loadTurnstileScript().then((turnstile) => {
      if (!active || !turnstile || !turnstileRef.current) return;
      const widgetId = turnstile.render(turnstileRef.current, {
        sitekey: effectiveSiteKey,
        callback: (token: string) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
      turnstileWidgetIdRef.current = widgetId;
    });

    return () => {
      active = false;
      removeTurnstileWidget(turnstileWidgetIdRef.current);
      turnstileWidgetIdRef.current = null;
    };
  }, [effectiveSiteKey, state.status, receipt]);

  function setAnswer(key: string, value: string | boolean) {
    setAnswers((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.status !== "ready" || submitting) return;

    setSubmitError(null);
    setFieldErrors({});

    if (!consentAttested) {
      setSubmitError(
        "Please confirm that you have read the Applicant Privacy Notice before submitting.",
      );
      setFieldErrors({ consent_attested: ["must be accepted to submit your application"] });
      return;
    }

    setSubmitting(true);
    const result = await submitJobApplication(
      state.job.slug,
      {
        applicant_full_name: fullName.trim(),
        applicant_email: email.trim(),
        applicant_phone: phone.trim(),
        applicant_address: address.trim() || undefined,
        consent_attested: consentAttested,
        turnstile_token: turnstileToken || undefined,
        answers,
      },
      apiBaseUrl,
    );
    setSubmitting(false);

    if (result.status === "created") {
      clearDraft(normalizedSlug || state.job.slug);
      setReceipt(result.application);
      return;
    }

    // Turnstile tokens are single-use: reset widget & clear token state on any non-201 response
    resetTurnstileWidget(turnstileWidgetIdRef.current);
    setTurnstileToken("");

    if (result.status === "validation_error") {
      setSubmitError(result.message);
      setFieldErrors(result.details);
      return;
    }

    setSubmitError(result.message);
  }

  function renderDynamicField(field: CareerFieldDefinition) {
    const inputId = `career-field-${field.key}`;
    const errorList = fieldErrors[`answers.${field.key}`] ?? [];
    const currentValue = answers[field.key];

    return (
      <div key={field.key} className="space-y-1.5">
        {field.field_type !== "checkbox" && (
          <label htmlFor={inputId} className="block text-[14.5px] font-semibold text-[#121212]">
            {field.label}
            {field.required && (
              <span className="ml-1 text-[#e22526]" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}

        {field.help_text && <p className="m-0 text-[13px] text-[#5f5c57]">{field.help_text}</p>}

        {field.field_type === "yes_no" && (
          <div
            role="radiogroup"
            aria-label={field.label}
            className="flex flex-wrap items-center gap-4 pt-1"
          >
            {(["yes", "no"] as const).map((option) => (
              <label
                key={option}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-[2px] border border-[#121212]/20 bg-white px-4 py-2 text-[14.5px] font-medium text-[#121212]"
              >
                <input
                  type="radio"
                  name={inputId}
                  value={option}
                  checked={currentValue === option}
                  required={field.required}
                  onChange={() => setAnswer(field.key, option)}
                  className="h-4 w-4 accent-[#e22526]"
                />
                <span>{option === "yes" ? "Yes" : "No"}</span>
              </label>
            ))}
          </div>
        )}

        {field.field_type === "checkbox" && (
          <label className="flex cursor-pointer items-start gap-2.5 text-[14.5px] text-[#121212]">
            <input
              id={inputId}
              type="checkbox"
              checked={currentValue === true}
              required={field.required}
              onChange={(e) => setAnswer(field.key, e.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-[#e22526]"
            />
            <span>
              <span className="font-semibold">{field.label}</span>
              {field.required && (
                <span className="ml-1 text-[#e22526]" aria-hidden="true">
                  *
                </span>
              )}
            </span>
          </label>
        )}

        {field.field_type === "select" && (
          <select
            id={inputId}
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
          >
            <option value="">Select an option</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        )}

        {field.field_type === "textarea" && (
          <textarea
            id={inputId}
            rows={4}
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="w-full rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2.5 text-[16px] text-[#121212]"
          />
        )}

        {field.field_type === "number" && (
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
          />
        )}

        {field.field_type === "date_month_year" && (
          <input
            id={inputId}
            type="month"
            placeholder="YYYY-MM"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
          />
        )}

        {field.field_type === "text" && (
          <input
            id={inputId}
            type="text"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
          />
        )}

        {errorList.length > 0 && (
          <p role="alert" className="m-0 text-[13.5px] font-medium text-[#b91c1c]">
            {errorList.join(". ")}
          </p>
        )}
      </div>
    );
  }

  if (state.status === "loading") {
    return (
      <div className="bg-white py-12 sm:py-16" data-testid="job-apply-loading-state">
        <div className="ambros-wrap max-w-3xl space-y-4">
          <p className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#5f5c57]">
            Loading Application Form…
          </p>
          <div className="h-10 w-2/3 animate-pulse rounded-[2px] bg-[#f6f5f2]" />
          <div className="h-64 w-full animate-pulse rounded-[2px] bg-[#f6f5f2]" />
        </div>
      </div>
    );
  }

  if (state.status === "not_found") {
    return (
      <div className="bg-white py-12 sm:py-16" data-testid="job-apply-not-found">
        <div className="ambros-wrap max-w-2xl space-y-5">
          <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 sm:p-8 space-y-4">
            <h1 className="ambros-display m-0 text-[clamp(1.9rem,4vw,2.8rem)] font-bold uppercase leading-[0.98] text-[#121212]">
              Position Closed or Not Found<span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="m-0 text-[15.5px] leading-[1.6] text-[#45433f]">
              This role is no longer accepting online applications. Browse current openings across
              Guam, Saipan, Palau, and American Samoa below.
            </p>
            <Link to="/careers" className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>View Open Positions</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="bg-white py-12 sm:py-16" data-testid="job-apply-error-state">
        <div className="ambros-wrap max-w-2xl space-y-5">
          <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 sm:p-8 space-y-4">
            <h1 className="ambros-display m-0 text-[clamp(1.8rem,4vw,2.6rem)] font-bold uppercase leading-[0.98] text-[#121212]">
              {state.message}
            </h1>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]"
              >
                Retry
              </button>
              <Link to="/careers" className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to Careers</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { job, applicantPrivacyNotice, platformMode } = state;
  const pdfHref = resolveJobPdfHref(job, apiBaseUrl);

  return (
    <div className="bg-white">
      {/* Job Header Band */}
      <section className="bg-[#121212] py-10 text-white sm:py-12">
        <div className="ambros-wrap max-w-4xl space-y-5">
          <Link
            to="/careers"
            className="ambros-display inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#d5d2cc] no-underline hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Open Positions</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="ambros-display rounded-[2px] px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-white"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              {job.branch.name}
            </span>
            <span className="ambros-display rounded-[2px] border border-white/25 px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-white">
              {EMPLOYMENT_TYPE_LABELS[job.employment_type] ?? job.employment_type}
            </span>
            {job.department && (
              <span className="text-[13.5px] text-[#d5d2cc]">{job.department}</span>
            )}
          </div>

          <h1 className="ambros-display m-0 text-[clamp(2rem,5vw,3.4rem)] font-bold uppercase leading-[0.95] text-white">
            {job.title}
            <span style={{ color: "var(--ambros-crimson)" }}>.</span>
          </h1>

          {job.location_label && (
            <p className="m-0 inline-flex items-center gap-1.5 text-[15px] text-[#d5d2cc]">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{job.location_label}</span>
            </p>
          )}

          <div className="pt-1">
            <a
              href={pdfHref}
              download={`ambros-application-${job.slug}.pdf`}
              className="ambros-btn ambros-btn--line-white h-[42px] px-4 text-[13.5px]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Prefer Paper? Download PDF Application</span>
            </a>
          </div>
        </div>
      </section>

      <div className="ambros-wrap max-w-4xl py-10 sm:py-12 space-y-8">
        {platformMode === "preview" && (
          <div
            data-testid="careers-preview-notice"
            className="rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] px-5 py-4 text-[14.5px] text-[#2a2927]"
          >
            {PREVIEW_MODE_LOCKED_NOTICE}
          </div>
        )}

        {receipt ? (
          <section
            aria-labelledby="application-confirmed-heading"
            data-testid="application-confirmation"
            className="rounded-[2px] border border-emerald-200 bg-emerald-50 p-6 sm:p-8 space-y-4"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div className="space-y-2">
                <h2
                  id="application-confirmed-heading"
                  className="ambros-display m-0 text-[26px] font-bold uppercase text-[#121212]"
                >
                  Application Received
                </h2>
                <p className="m-0 text-[15.5px] text-[#2a2927]">
                  Thank you for applying for <strong>{receipt.job_title}</strong> (
                  {receipt.branch_name}).
                </p>
                <p className="m-0 text-[15px] font-semibold text-[#121212]">
                  Reference Number:{" "}
                  <span
                    data-testid="application-public-reference"
                    className="rounded bg-white px-2 py-0.5 font-mono text-[14.5px]"
                  >
                    {receipt.public_reference}
                  </span>
                </p>
                <p
                  data-testid="application-confirmation-notice"
                  className="m-0 rounded-[2px] border border-emerald-200 bg-white px-4 py-3 text-[14.5px] text-[#2a2927]"
                >
                  {receipt.confirmation_notice}
                </p>
              </div>
            </div>

            <div className="pt-2">
              <Link to="/careers" className="ambros-btn ambros-btn--line h-[44px] px-5 text-[14px]">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Return to Open Positions</span>
              </Link>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            {/* Role Details Sidebar */}
            <aside className="space-y-6">
              <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-5 space-y-4">
                <h2 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                  About This Role
                </h2>
                <p className="m-0 text-[14.5px] leading-[1.6] text-[#2a2927]">{job.summary}</p>
                {job.responsibilities && (
                  <div className="space-y-1">
                    <h3 className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#5f5c57]">
                      Responsibilities
                    </h3>
                    <p className="m-0 whitespace-pre-line text-[14px] leading-[1.55] text-[#2a2927]">
                      {job.responsibilities}
                    </p>
                  </div>
                )}
                {job.qualifications && (
                  <div className="space-y-1">
                    <h3 className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#5f5c57]">
                      Qualifications
                    </h3>
                    <p className="m-0 whitespace-pre-line text-[14px] leading-[1.55] text-[#2a2927]">
                      {job.qualifications}
                    </p>
                  </div>
                )}
                {job.compensation_note && (
                  <div className="border-t border-[#e4e2dd] pt-3">
                    <p className="m-0 text-[13.5px] font-semibold text-[#121212]">
                      {job.compensation_note}
                    </p>
                  </div>
                )}
              </div>
            </aside>

            {/* Online Application Form */}
            <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-6">
              <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-6 space-y-5">
                <h2 className="ambros-display m-0 text-[20px] font-bold uppercase text-[#121212]">
                  Online Employment Application
                </h2>

                {submitError && (
                  <div
                    role="alert"
                    data-testid="application-submit-error"
                    className="flex items-start gap-2.5 rounded-[2px] border border-[#e22526]/40 bg-[#fef2f2] p-4 text-[14.5px] text-[#991b1b]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="applicant-full-name"
                      className="block text-[14.5px] font-semibold text-[#121212]"
                    >
                      Full Name <span className="text-[#e22526]">*</span>
                    </label>
                    <input
                      id="applicant-full-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
                    />
                    {fieldErrors.applicant_full_name && (
                      <p className="m-0 text-[13px] font-medium text-[#b91c1c]">
                        {fieldErrors.applicant_full_name.join(". ")}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="applicant-email"
                        className="block text-[14.5px] font-semibold text-[#121212]"
                      >
                        Email Address <span className="text-[#e22526]">*</span>
                      </label>
                      <input
                        id="applicant-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
                      />
                      {fieldErrors.applicant_email && (
                        <p className="m-0 text-[13px] font-medium text-[#b91c1c]">
                          {fieldErrors.applicant_email.join(". ")}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="applicant-phone"
                        className="block text-[14.5px] font-semibold text-[#121212]"
                      >
                        Phone Number <span className="text-[#e22526]">*</span>
                      </label>
                      <input
                        id="applicant-phone"
                        type="tel"
                        required
                        autoComplete="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
                      />
                      {fieldErrors.applicant_phone && (
                        <p className="m-0 text-[13px] font-medium text-[#b91c1c]">
                          {fieldErrors.applicant_phone.join(". ")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="applicant-address"
                      className="block text-[14.5px] font-semibold text-[#121212]"
                    >
                      Mailing Address{" "}
                      <span className="text-[13px] font-normal text-[#5f5c57]">(Optional)</span>
                    </label>
                    <input
                      id="applicant-address"
                      type="text"
                      autoComplete="street-address"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full min-h-[44px] rounded-[2px] border border-[#121212]/25 bg-white px-3 py-2 text-[16px] text-[#121212]"
                    />
                  </div>
                </div>

                {/* Dynamic Configured Screening Questions (grouped visually by section when configured) */}
                {job.effective_fields.length > 0 && (
                  <div className="space-y-4 border-t border-[#e4e2dd] pt-5">
                    <h3 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.1em] text-[#121212]">
                      Position Questions
                    </h3>
                    {groupFieldsBySection(job.effective_fields).map((group, idx) =>
                      group.section ? (
                        <fieldset
                          key={`${group.section}-${idx}`}
                          data-testid={`career-section-${group.section.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                          className="m-0 space-y-4 rounded-[2px] border border-[#e4e2dd] bg-[#faf9f7] p-4"
                        >
                          <legend className="ambros-display px-1 text-[13px] font-bold uppercase tracking-[0.14em] text-[#45433f]">
                            {group.section}
                          </legend>
                          {group.fields.map((field) => renderDynamicField(field))}
                        </fieldset>
                      ) : (
                        <div key={`ungrouped-${idx}`} className="space-y-4">
                          {group.fields.map((field) => renderDynamicField(field))}
                        </div>
                      ),
                    )}
                  </div>
                )}

                {/* Inline Applicant Privacy Notice + Required Consent */}
                <div className="space-y-3 border-t border-[#e4e2dd] pt-5">
                  <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-4 space-y-1.5">
                    <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12.5px] font-bold uppercase tracking-[0.12em] text-[#121212]">
                      <ShieldCheck
                        className="h-4 w-4"
                        style={{ color: "var(--ambros-crimson)" }}
                        aria-hidden="true"
                      />
                      <span>Applicant Privacy Notice</span>
                    </p>
                    <p className="m-0 text-[13.5px] leading-[1.55] text-[#45433f]">
                      {applicantPrivacyNotice} Applications are retained for 12 months unless a
                      legal hold applies.{" "}
                      <Link
                        to="/privacy"
                        className="font-semibold text-[#121212] underline underline-offset-4"
                      >
                        Full Privacy Policy
                      </Link>
                    </p>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 text-[14.5px] text-[#121212]">
                    <input
                      id="applicant-consent"
                      type="checkbox"
                      checked={consentAttested}
                      required
                      onChange={(e) => setConsentAttested(e.target.checked)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#e22526]"
                    />
                    <span>
                      I have read the{" "}
                      <Link to="/privacy" className="underline underline-offset-4">
                        Applicant Privacy Notice
                      </Link>{" "}
                      and consent to Ambros Inc. securely processing my application for hiring
                      review. <span className="text-[#e22526]">*</span>
                    </span>
                  </label>
                </div>

                {/* Turnstile Container */}
                <div data-testid="turnstile-container" ref={turnstileRef} />

                <button
                  type="submit"
                  disabled={submitting}
                  className="ambros-btn ambros-btn--red w-full disabled:opacity-60"
                >
                  {submitting ? "Submitting Application…" : "Submit Application"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
