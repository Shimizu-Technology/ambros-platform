import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { RichText } from "@ambros/rich-text";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  MapPin,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import {
  ACCEPTED_DOCUMENT_INPUT_ATTR,
  CAREERS_UNAVAILABLE_MESSAGE,
  EMPLOYMENT_TYPE_LABELS,
  fetchPublicJob,
  formatDocumentByteSize,
  requestJobUploadToken,
  resolveJobPdfHref,
  submitJobApplication,
  uploadFileToPresignedPost,
  validateApplicantDocumentFile,
  validateApplication,
  type CareerFieldDefinition,
  type PublicJobDetail,
  type SubmittedJobApplicationReceipt,
} from "../lib/careers";
import { EqualOpportunityNotice } from "../components/EqualOpportunityNotice";
import { getPlatformMode, type PublicSiteSettings } from "../lib/siteSettings";
import {
  forgetTurnstileScript,
  loadTurnstileScript,
  removeTurnstileWidget,
  resetTurnstileWidget,
} from "../lib/turnstile";
import { usePageTitle } from "../lib/pageTitle";
import { FormErrorSummary, type FormErrorField } from "../components/FormErrorSummary";

const DEFAULT_TURNSTILE_SITE_KEY = (
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? ""
).trim();

interface JobApplicationDraft {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  answers: Record<string, string | boolean>;
  consentAttested: boolean;
}

/** "January 31, 2027": the job's last day to apply, on its island's calendar. */
function formatClosingDay(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "Pacific/Guam",
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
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
    const sectionName = field.section?.trim() || "Additional questions";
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

type ErrorField = FormErrorField;

/** The element that takes focus for a screening question (the first radio for yes/no). */
function dynamicFieldFocusId(field: CareerFieldDefinition): string {
  const inputId = `career-field-${field.key}`;
  return field.field_type === "yes_no" ? `${inputId}-yes` : inputId;
}

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      job: PublicJobDetail;
      applicantPrivacyNotice: string;
      /** The notice version the page shows; unknown for a prerendered job (then not sent). */
      privacyNoticeVersion?: string;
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

  // Optional private résumé/document attachment state (never persisted to sessionStorage)
  const [attachedDocument, setAttachedDocument] = useState<{
    uploadToken: string;
    filename: string;
    byteSize: number;
    contentType: string;
  } | null>(null);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [documentError, setDocumentError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  // Goes up to draw the check again when it never appeared (its script was blocked or hung).
  const [turnstileAttempt, setTurnstileAttempt] = useState(0);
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
    setAttachedDocument(null);
    setUploadingDocument(false);
    setDocumentError(null);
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
          privacyNoticeVersion: result.privacyNoticeVersion,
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
        action: "job_application",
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
  }, [effectiveSiteKey, state.status, receipt, turnstileAttempt]);

  /** A fresh check for the next send: the same widget reset, or drawn again if it never appeared. */
  function renewTurnstile() {
    setTurnstileToken("");
    if (turnstileWidgetIdRef.current) {
      resetTurnstileWidget(turnstileWidgetIdRef.current);
    } else if (effectiveSiteKey) {
      forgetTurnstileScript();
      setTurnstileAttempt((n) => n + 1);
    }
  }

  function clearFieldError(key: string) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function setAnswer(key: string, value: string | boolean) {
    setAnswers((prev) => ({ ...prev, [key]: value }));
    clearFieldError(`answers.${key}`);
  }

  function resetFileInput() {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleDocumentSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || state.status !== "ready") return;

    setDocumentError(null);
    setFieldErrors((prev) => {
      if (!prev.upload_token) return prev;
      const next = { ...prev };
      delete next.upload_token;
      return next;
    });

    const validation = validateApplicantDocumentFile(file);
    if (!validation.valid) {
      setDocumentError(validation.message);
      resetFileInput();
      return;
    }

    setUploadingDocument(true);
    const tokenResult = await requestJobUploadToken(
      state.job.slug,
      {
        filename: file.name,
        content_type: validation.contentType,
        byte_size: file.size,
      },
      apiBaseUrl,
    );

    if (tokenResult.status !== "created") {
      setDocumentError(tokenResult.message);
      setUploadingDocument(false);
      resetFileInput();
      return;
    }

    const uploadResult = await uploadFileToPresignedPost(tokenResult.upload, file);
    if (uploadResult.status !== "ok") {
      setDocumentError(uploadResult.message);
      setUploadingDocument(false);
      resetFileInput();
      return;
    }

    setAttachedDocument({
      uploadToken: tokenResult.uploadToken,
      filename: tokenResult.filename,
      byteSize: file.size,
      contentType: tokenResult.contentType,
    });
    setUploadingDocument(false);
    resetFileInput();
  }

  function handleRemoveDocument() {
    setAttachedDocument(null);
    setDocumentError(null);
    resetFileInput();
  }

  // Every field that can carry an error, in page order, with the element that takes focus.
  function errorFieldOrder(fields: CareerFieldDefinition[]): ErrorField[] {
    return [
      { key: "applicant_full_name", id: "applicant-full-name", label: "Full name" },
      { key: "applicant_email", id: "applicant-email", label: "Email address" },
      { key: "applicant_phone", id: "applicant-phone", label: "Phone number" },
      ...groupFieldsBySection(fields).flatMap((group) =>
        group.fields.map((field) => ({
          key: `answers.${field.key}`,
          id: dynamicFieldFocusId(field),
          label: field.label,
        })),
      ),
      { key: "upload_token", id: "applicant-document-upload", label: "Résumé or document" },
      { key: "consent_attested", id: "applicant-consent", label: "Privacy notice consent" },
    ];
  }

  // Focus moves to the first field that needs attention once its error has rendered.
  function focusFirstInvalid(errors: Record<string, string[]>, fields: CareerFieldDefinition[]) {
    const first = errorFieldOrder(fields).find((field) => (errors[field.key] ?? []).length > 0);
    if (!first) return;
    window.requestAnimationFrame(() => document.getElementById(first.id)?.focus());
  }

  /**
   * HR changed the questions after this page loaded: load them again, keep each answer whose
   * question still exists with the same kind of answer, and ask the applicant to check the rest.
   */
  async function reloadChangedForm(
    loaded: PublicJobDetail,
    shownNoticeVersion: string | undefined,
    message: string,
  ) {
    const result = await fetchPublicJob(loaded.slug, apiBaseUrl);
    if (result.status !== "ok") {
      setSubmitError(
        "This form was updated. Please reload the page and check your answers before sending.",
      );
      return;
    }
    const oldTypes = new Map(loaded.effective_fields.map((f) => [f.key, f.field_type]));
    setAnswers((current) => {
      const kept: Record<string, string | boolean> = {};
      for (const field of result.job.effective_fields) {
        if (oldTypes.get(field.key) !== field.field_type || !(field.key in current)) continue;
        const value = current[field.key]!;
        // A choice that was removed or renamed is dropped, so the dropdown asks again.
        if (
          field.field_type === "select" &&
          !(typeof value === "string" && (field.options ?? []).includes(value))
        ) {
          continue;
        }
        kept[field.key] = value;
      }
      return kept;
    });
    setState({
      status: "ready",
      job: result.job,
      applicantPrivacyNotice: result.applicantPrivacyNotice,
      privacyNoticeVersion: result.privacyNoticeVersion,
      platformMode: result.platformMode,
    });
    // The notice changed too: the old tick was for other words, so ask again.
    if (result.privacyNoticeVersion !== shownNoticeVersion) askConsentAgain();
    setSubmitError(message);
  }

  /** The applicant privacy notice changed: untick consent and point at the box. */
  function askConsentAgain() {
    setConsentAttested(false);
    setFieldErrors({ consent_attested: ["Read the updated notice above, then tick this box."] });
    window.requestAnimationFrame(() => document.getElementById("applicant-consent")?.focus());
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.status !== "ready" || submitting || uploadingDocument) return;

    setSubmitError(null);
    setFieldErrors({});

    // Check every required field on the client first, so an incomplete application is
    // marked field by field instead of failing on consent alone.
    const localErrors = validateApplication({
      fullName,
      email,
      phone,
      answers,
      consentAttested,
      fields: state.job.effective_fields,
    });
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      focusFirstInvalid(localErrors, state.job.effective_fields);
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
        upload_token: attachedDocument?.uploadToken,
        answers,
        form_version: state.job.form_version,
        privacy_notice_version: state.privacyNoticeVersion,
      },
      apiBaseUrl,
    );

    if (result.status === "notice_changed") {
      renewTurnstile();
      // Show the new notice and ask for consent again; every answer stays as typed.
      setState({
        ...state,
        applicantPrivacyNotice: result.applicantPrivacyNotice ?? state.applicantPrivacyNotice,
        privacyNoticeVersion: result.privacyNoticeVersion ?? undefined,
      });
      askConsentAgain();
      setSubmitError(result.message);
      setSubmitting(false);
      return;
    }

    if (result.status === "form_changed") {
      renewTurnstile();
      // Submit stays off until the new questions are in, so a second tap can't resend the old form.
      try {
        await reloadChangedForm(state.job, state.privacyNoticeVersion, result.message);
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setSubmitting(false);

    if (result.status === "created") {
      clearDraft(normalizedSlug || state.job.slug);
      setAttachedDocument(null);
      setDocumentError(null);
      setReceipt(result.application);
      return;
    }

    // Turnstile tokens are single-use: reset widget & clear token state on any non-201 response
    renewTurnstile();

    if (result.status === "validation_error") {
      if (result.details.upload_token) {
        setAttachedDocument(null);
        setDocumentError(result.details.upload_token.join(". "));
      }
      setSubmitError(result.message);
      setFieldErrors(result.details);
      focusFirstInvalid(result.details, state.job.effective_fields);
      return;
    }

    setSubmitError(result.message);
  }

  function renderDynamicField(field: CareerFieldDefinition) {
    const inputId = `career-field-${field.key}`;
    const errorList = fieldErrors[`answers.${field.key}`] ?? [];
    const currentValue = answers[field.key];
    const invalid = errorList.length > 0;
    const errorId = `${inputId}-error`;
    const a11y = {
      "aria-invalid": invalid ? (true as const) : undefined,
      "aria-describedby": invalid ? errorId : undefined,
    };

    return (
      <div key={field.key} className="space-y-1.5">
        {field.field_type === "yes_no" ? (
          // A radio group has no single control to point a <label> at, so the question is a
          // plain text element the group names itself by (aria-labelledby).
          <span id={`${inputId}-label`} className="block text-[14.5px] font-semibold text-ink">
            {field.label}
            {field.required && (
              <span className="ml-1 text-red-ink" aria-hidden="true">
                *
              </span>
            )}
          </span>
        ) : field.field_type !== "checkbox" ? (
          <label htmlFor={inputId} className="block text-[14.5px] font-semibold text-ink">
            {field.label}
            {field.required && (
              <span className="ml-1 text-red-ink" aria-hidden="true">
                *
              </span>
            )}
          </label>
        ) : null}

        {field.help_text && <p className="mt-0 mb-2.5 text-[13px] text-ink-2">{field.help_text}</p>}

        {field.field_type === "yes_no" && (
          <div
            role="radiogroup"
            aria-labelledby={`${inputId}-label`}
            aria-describedby={invalid ? errorId : undefined}
            aria-required={field.required || undefined}
            aria-invalid={invalid || undefined}
            className="flex flex-wrap items-center gap-4 pt-1"
          >
            {(["yes", "no"] as const).map((option) => (
              <label
                key={option}
                className="choice inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] border border-ink/20 bg-mat px-4 py-2 text-[14.5px] font-medium text-ink"
              >
                <input
                  id={`${inputId}-${option}`}
                  type="radio"
                  name={inputId}
                  value={option}
                  checked={currentValue === option}
                  required={field.required}
                  onChange={() => setAnswer(field.key, option)}
                  {...a11y}
                  className="h-4 w-4 accent-red-ink"
                />
                <span>{option === "yes" ? "Yes" : "No"}</span>
              </label>
            ))}
          </div>
        )}

        {field.field_type === "checkbox" && (
          <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 text-[14.5px] text-ink">
            <input
              id={inputId}
              {...a11y}
              type="checkbox"
              checked={currentValue === true}
              required={field.required}
              onChange={(e) => setAnswer(field.key, e.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-red-ink"
            />
            <span>
              <span className="font-semibold">{field.label}</span>
              {field.required && (
                <span className="ml-1 text-red-ink" aria-hidden="true">
                  *
                </span>
              )}
            </span>
          </label>
        )}

        {field.field_type === "select" && (
          <select
            id={inputId}
            {...a11y}
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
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
            {...a11y}
            rows={4}
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="form-input w-full rounded-[10px] border border-form-boundary bg-mat px-3 py-2.5 text-[16px] text-ink"
          />
        )}

        {field.field_type === "number" && (
          <input
            id={inputId}
            {...a11y}
            type="number"
            inputMode="numeric"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
          />
        )}

        {field.field_type === "date_month_year" && (
          <input
            id={inputId}
            {...a11y}
            type="month"
            placeholder="YYYY-MM"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
          />
        )}

        {field.field_type === "text" && (
          <input
            id={inputId}
            {...a11y}
            type="text"
            value={typeof currentValue === "string" ? currentValue : ""}
            required={field.required}
            onChange={(e) => setAnswer(field.key, e.target.value)}
            className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
          />
        )}

        {errorList.length > 0 && (
          <p id={errorId} className="field-error">
            {errorList.join(" ")}
          </p>
        )}
      </div>
    );
  }

  usePageTitle(
    state.status === "ready"
      ? `Apply: ${state.job.title}`
      : state.status === "not_found"
        ? "Position closed"
        : null,
  );

  if (state.status === "loading") {
    return (
      <div className="page-top pb-12 sm:pb-16" data-testid="job-apply-loading-state">
        <div className="ambros-wrap max-w-3xl space-y-4">
          <p className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.16em] text-ink-2">
            Loading application form…
          </p>
          <div className="h-10 w-2/3 animate-pulse rounded-[2px] bg-paper-2" />
          <div className="h-64 w-full animate-pulse rounded-[2px] bg-paper-2" />
        </div>
      </div>
    );
  }

  if (state.status === "not_found") {
    return (
      <div className="page-top pb-12 sm:pb-16" data-testid="job-apply-not-found">
        <div className="ambros-wrap max-w-2xl space-y-5">
          <div className="grid gap-4">
            <h1 className="ambros-display m-0 text-[clamp(1.9rem,4vw,2.8rem)] font-bold uppercase leading-[0.98] text-ink">
              Position closed or not found.
            </h1>
            <p className="m-0 text-[15.5px] leading-[1.6] text-ink-2">
              This role is no longer accepting online applications. Browse current openings across
              Guam, Saipan, Palau, and American Samoa below.
            </p>
            <Link to="/careers" className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>View open positions</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="page-top pb-12 sm:pb-16" data-testid="job-apply-error-state">
        <div className="ambros-wrap max-w-2xl space-y-5">
          <div className="grid gap-4">
            <h1 className="ambros-display m-0 text-[clamp(1.8rem,4vw,2.6rem)] font-bold uppercase leading-[0.98] text-ink">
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
  const preview = getPlatformMode() === "preview" && platformMode === "preview";
  const invalidFields = errorFieldOrder(job.effective_fields).filter(
    (field) => (fieldErrors[field.key] ?? []).length > 0,
  );
  const pdfHref = resolveJobPdfHref(job, apiBaseUrl);
  // Left out when the date can't be read, rather than "Apply by " with nothing after it.
  const closingDay = job.closes_at ? formatClosingDay(job.closes_at, job.branch.timezone) : "";

  return (
    <div>
      {/* Job Header Band */}
      <section className="page-band text-ink">
        <div className="ambros-wrap job-intro flex min-w-0 max-w-4xl flex-col items-start gap-4">
          <Link to="/careers" className="back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All open positions</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="ambros-display rounded-full px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-white"
              style={{ backgroundColor: "var(--red-ink)" }}
            >
              {job.branch.name}
            </span>
            <span className="ambros-display rounded-full bg-paper-2 px-2.5 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink">
              {EMPLOYMENT_TYPE_LABELS[job.employment_type] ?? job.employment_type}
            </span>
            {job.department && <span className="text-[13.5px] text-ink-2">{job.department}</span>}
          </div>

          <h1 className="ambros-display m-0 text-[clamp(2rem,5vw,3.4rem)] font-bold uppercase leading-[0.95] text-ink [overflow-wrap:anywhere]">
            {job.title}.
          </h1>

          {job.location_label && (
            <p className="m-0 inline-flex items-center gap-1.5 text-[15px] text-ink-2">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{job.location_label}</span>
            </p>
          )}

          <div className="pt-1">
            <a
              href={pdfHref}
              download={`ambros-application-${job.slug}.pdf`}
              // Wraps instead of running off a phone screen when the system font is wide (the
              // button style keeps text on one line).
              className="ambros-btn ambros-btn--line h-auto min-h-[44px] max-w-full whitespace-normal px-4 py-2 text-left text-[13.5px] leading-snug"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                Prefer paper? Download the PDF application
              </span>
            </a>
          </div>
        </div>
      </section>

      <div className="ambros-wrap max-w-4xl py-10 sm:py-12 space-y-8">
        {preview && !receipt && (
          <div
            data-testid="careers-preview-notice"
            className="border-l-4 border-red pl-4 text-[14.5px] text-ink"
          >
            This is a test copy of the site. It saves your application here. Only a Shimizu
            Technology test inbox gets an email alert.
          </div>
        )}

        {receipt ? (
          <section
            aria-labelledby="application-confirmed-heading"
            data-testid="application-confirmation"
            className="rounded-[10px] border border-emerald-200 bg-emerald-50 p-6 sm:p-8 space-y-4"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div className="space-y-2">
                <h2
                  id="application-confirmed-heading"
                  className="ambros-display m-0 text-[26px] font-bold uppercase text-ink"
                >
                  Application received
                </h2>
                <p className="m-0 text-[15.5px] text-ink">
                  Thank you for applying for <strong>{receipt.job_title}</strong> (
                  {receipt.branch_name}).
                </p>
                <p className="m-0 text-[15px] font-semibold text-ink">
                  Reference number:{" "}
                  <span
                    data-testid="application-public-reference"
                    className="rounded bg-mat px-2 py-0.5 font-mono text-[14.5px]"
                  >
                    {receipt.public_reference}
                  </span>
                </p>
                {receipt.documents && receipt.documents.length > 0 && (
                  <p
                    data-testid="application-attached-document-receipt"
                    className="m-0 text-[14px] text-ink"
                  >
                    Attached document:{" "}
                    <strong>{receipt.documents.map((doc) => doc.filename).join(", ")}</strong>
                  </p>
                )}
                <p
                  data-testid="application-confirmation-notice"
                  className="m-0 rounded-[10px] border border-emerald-200 bg-mat px-4 py-3 text-[14.5px] text-ink"
                >
                  {receipt.preview_mode && !preview
                    ? "Your application was saved."
                    : receipt.confirmation_notice}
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
            <aside className="min-w-0 space-y-6 [overflow-wrap:anywhere]">
              <div className="hair-section grid gap-3">
                <h2 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.12em] text-ink">
                  About this role
                </h2>
                <p className="m-0 text-[14.5px] leading-[1.6] text-ink">{job.summary}</p>
                {job.responsibilities && (
                  <div className="grid gap-2.5">
                    <h3 className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                      Responsibilities
                    </h3>
                    <p className="m-0 whitespace-pre-line text-[14px] leading-[1.55] text-ink">
                      {job.responsibilities}
                    </p>
                  </div>
                )}
                {job.qualifications && (
                  <div className="grid gap-2.5">
                    <h3 className="ambros-display m-0 text-[13px] font-semibold uppercase tracking-[0.12em] text-ink-2">
                      Qualifications
                    </h3>
                    <p className="m-0 whitespace-pre-line text-[14px] leading-[1.55] text-ink">
                      {job.qualifications}
                    </p>
                  </div>
                )}
                {(job.compensation_note || closingDay) && (
                  <div className="space-y-1 border-t border-line pt-3">
                    {job.compensation_note && (
                      <p data-testid="job-pay" className="m-0 text-[13.5px] font-semibold text-ink">
                        {job.compensation_note}
                      </p>
                    )}
                    {closingDay && (
                      <p data-testid="job-closes" className="m-0 text-[13.5px] text-ink-2">
                        Apply by {closingDay}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </aside>

            {/* Online Application Form */}
            <form onSubmit={(e) => void handleSubmit(e)} noValidate className="min-w-0 space-y-6">
              <div className="hair-section grid gap-3">
                <h2 className="ambros-display m-0 text-[20px] font-bold uppercase text-ink">
                  Online employment application
                </h2>
                {preview && (
                  <p className="m-0 border-l-4 border-red pl-3 text-[14px] font-semibold text-ink">
                    This is a test copy. Don’t submit this form or upload documents.
                  </p>
                )}
                <div className="grid gap-2 text-[15px]">
                  <h3 className="m-0 font-semibold">Have these ready</h3>
                  <ul className="m-0 list-disc pl-5">
                    <li>Your contact details</li>
                    <li>The shift you can work</li>
                    <li>Your work experience</li>
                    <li>Your résumé (optional)</li>
                  </ul>
                </div>
                <p className="m-0 text-[14px] text-ink-2">
                  Fields marked <span className="text-red-ink">*</span> are required.
                </p>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="applicant-full-name"
                      className="block text-[14.5px] font-semibold text-ink"
                    >
                      Full name <span className="text-red-ink">*</span>
                    </label>
                    <input
                      id="applicant-full-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        clearFieldError("applicant_full_name");
                      }}
                      aria-invalid={fieldErrors.applicant_full_name ? true : undefined}
                      aria-describedby={
                        fieldErrors.applicant_full_name ? "applicant-full-name-error" : undefined
                      }
                      className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                    />
                    {fieldErrors.applicant_full_name && (
                      <p id="applicant-full-name-error" className="field-error">
                        {fieldErrors.applicant_full_name.join(" ")}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="applicant-email"
                        className="block text-[14.5px] font-semibold text-ink"
                      >
                        Email address <span className="text-red-ink">*</span>
                      </label>
                      <input
                        id="applicant-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          clearFieldError("applicant_email");
                        }}
                        aria-invalid={fieldErrors.applicant_email ? true : undefined}
                        aria-describedby={
                          fieldErrors.applicant_email ? "applicant-email-error" : undefined
                        }
                        className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                      />
                      {fieldErrors.applicant_email && (
                        <p id="applicant-email-error" className="field-error">
                          {fieldErrors.applicant_email.join(" ")}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="applicant-phone"
                        className="block text-[14.5px] font-semibold text-ink"
                      >
                        Phone number <span className="text-red-ink">*</span>
                      </label>
                      <input
                        id="applicant-phone"
                        type="tel"
                        required
                        autoComplete="tel"
                        value={phone}
                        onChange={(e) => {
                          setPhone(e.target.value);
                          clearFieldError("applicant_phone");
                        }}
                        aria-invalid={fieldErrors.applicant_phone ? true : undefined}
                        aria-describedby={
                          fieldErrors.applicant_phone ? "applicant-phone-error" : undefined
                        }
                        className="form-input w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                      />
                      {fieldErrors.applicant_phone && (
                        <p id="applicant-phone-error" className="field-error">
                          {fieldErrors.applicant_phone.join(" ")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="applicant-address"
                      className="block text-[14.5px] font-semibold text-ink"
                    >
                      Mailing address{" "}
                      <span className="text-[13px] font-normal text-ink-2">(optional)</span>
                    </label>
                    <input
                      id="applicant-address"
                      type="text"
                      autoComplete="street-address"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full min-h-[44px] rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                    />
                  </div>
                </div>

                {/* Dynamic Configured Screening Questions (grouped visually by section when configured) */}
                {job.effective_fields.length > 0 && (
                  <div className="grid gap-3 border-t border-line pt-5">
                    <h3 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.1em] text-ink">
                      Position questions
                    </h3>
                    {groupFieldsBySection(job.effective_fields).map((group, idx) =>
                      group.section ? (
                        <fieldset
                          key={`${group.section}-${idx}`}
                          data-testid={`career-section-${group.section.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                          className="m-0 min-w-0 space-y-4 border-0 border-t border-line p-0 pt-4"
                        >
                          <legend className="ambros-display float-left mb-3 w-full p-0 text-[13px] font-bold uppercase tracking-[0.14em] text-ink-2">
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

                {/* Optional Private Résumé / Document Upload */}
                <div
                  data-testid="applicant-document-upload-section"
                  className="space-y-3 border-t border-line pt-5"
                >
                  <div className="grid gap-2.5">
                    <h3 className="ambros-display m-0 text-[16px] font-bold uppercase tracking-[0.1em] text-ink">
                      Résumé or supporting document{" "}
                      <span className="font-sans text-[13px] font-normal normal-case tracking-normal text-ink-2">
                        (optional)
                      </span>
                    </h3>
                    <p className="m-0 text-[13.5px] leading-[1.5] text-ink-2">
                      Attach a résumé or a clear phone photo of your completed paper application.
                      Accepted formats: PDF, DOCX, JPG, PNG, or HEIC (up to 10 MB). Legacy .doc
                      files are not accepted.
                    </p>
                  </div>

                  {attachedDocument ? (
                    <div
                      data-testid="attached-document-card"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileText
                          className="h-4 w-4 shrink-0 text-emerald-700"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="m-0 truncate text-[14px] font-semibold text-ink">
                            {attachedDocument.filename}
                          </p>
                          <p className="m-0 text-[12.5px] text-ink-2">
                            {formatDocumentByteSize(attachedDocument.byteSize)} · Uploaded securely
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveDocument}
                        disabled={submitting}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-ink/20 bg-mat px-3 py-1 text-[13px] font-semibold text-ink hover:bg-paper-2 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label
                        htmlFor="applicant-document-upload"
                        className={`flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-ink/30 bg-mat px-4 py-3 text-[14px] font-semibold text-ink hover:border-ink/60 focus-within:ring-2 focus-within:ring-red focus-within:ring-offset-2 ${
                          uploadingDocument || submitting ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          {uploadingDocument
                            ? "Uploading document securely…"
                            : "Choose file (PDF, DOCX, JPG, PNG, HEIC)"}
                        </span>
                        <input
                          ref={fileInputRef}
                          id="applicant-document-upload"
                          data-testid="applicant-document-input"
                          type="file"
                          accept={ACCEPTED_DOCUMENT_INPUT_ATTR}
                          disabled={uploadingDocument || submitting}
                          onChange={(e) => void handleDocumentSelect(e)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  )}

                  {documentError && (
                    <div
                      role="alert"
                      data-testid="applicant-document-error"
                      className="field-error flex items-start gap-2"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{documentError}</span>
                    </div>
                  )}
                </div>

                {/* Equal opportunity and accommodations (LC-18) */}
                <div className="border-t border-line pt-5">
                  <EqualOpportunityNotice siteSettings={siteSettings} compact />
                </div>

                {/* Inline Applicant privacy notice + Required Consent */}
                <div className="space-y-3 border-t border-line pt-5">
                  <div className="space-y-1.5">
                    <p className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12.5px] font-bold uppercase tracking-[0.12em] text-ink">
                      <ShieldCheck
                        className="h-4 w-4"
                        style={{ color: "var(--red-ink)" }}
                        aria-hidden="true"
                      />
                      <span>Applicant privacy notice</span>
                    </p>
                    <RichText
                      markdown={applicantPrivacyNotice}
                      preset="body"
                      className="rich-text text-[13.5px] leading-[1.55] text-ink-2"
                    />
                    <p className="m-0 text-[13.5px] leading-[1.55] text-ink-2">
                      We keep applications for 12 months after the date you apply, our hiring
                      decision or the job posting closing, whichever is latest, then delete them,
                      unless a legal matter requires longer.{" "}
                      <Link
                        to="/privacy"
                        className="font-semibold text-ink underline underline-offset-4"
                      >
                        Full privacy policy
                      </Link>
                    </p>
                  </div>

                  <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 text-[14.5px] text-ink">
                    <input
                      id="applicant-consent"
                      type="checkbox"
                      checked={consentAttested}
                      required
                      aria-invalid={fieldErrors.consent_attested ? true : undefined}
                      aria-describedby={
                        fieldErrors.consent_attested ? "applicant-consent-error" : undefined
                      }
                      onChange={(e) => {
                        setConsentAttested(e.target.checked);
                        clearFieldError("consent_attested");
                      }}
                      className="mt-1 h-4 w-4 shrink-0 accent-red-ink"
                    />
                    <span>
                      I have read the{" "}
                      <Link to="/privacy" className="underline underline-offset-4">
                        Applicant privacy notice
                      </Link>{" "}
                      and consent to Ambros Inc. securely processing my application for hiring
                      review. <span className="text-red-ink">*</span>
                    </span>
                  </label>
                  {fieldErrors.consent_attested && (
                    <p id="applicant-consent-error" className="field-error pl-[26px]">
                      {fieldErrors.consent_attested.join(" ")}
                    </p>
                  )}
                </div>

                {/* Turnstile Container */}
                <div
                  data-testid="turnstile-container"
                  ref={turnstileRef}
                  className={effectiveSiteKey ? "turnstile-slot" : undefined}
                />

                <button
                  type="submit"
                  disabled={submitting || uploadingDocument}
                  className="ambros-btn ambros-btn--red w-full disabled:opacity-60"
                >
                  {uploadingDocument
                    ? "Waiting for upload…"
                    : submitting
                      ? "Submitting application…"
                      : "Submit application"}
                </button>

                {/* Summary next to the submit button, its space reserved so the button never
                    moves (UI-07). It names each field above that needs a fix; each name moves
                    focus to that field. */}
                <FormErrorSummary
                  message={submitError}
                  fields={invalidFields}
                  testId="application-submit-error"
                />
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
