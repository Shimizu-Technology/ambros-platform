import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getPlatformMode } from "../lib/siteSettings";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Globe,
  Handshake,
  Info,
  Mail,
  ShieldCheck,
  Sparkles,
  Truck,
  type LucideIcon,
} from "lucide-react";
import {
  INQUIRY_DOORS,
  getInquiryDoorMeta,
  normalizeInquiryDoor,
  submitPublicInquiry,
  type InquiryKind,
  type SponsorshipScope,
  type SubmitPublicInquiryResponse,
} from "../lib/inquiries";
import { OCEANIA_HUB_LINKS, fetchPublicBranches, type PublicBranch } from "../lib/oceania";
import {
  removeTurnstileWidget,
  renderTurnstileWidget,
  resetTurnstileWidget,
} from "../lib/turnstile";

export const CONTACT_DRAFT_STORAGE_KEY = "ambros_contact_draft_v1";

interface ContactPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBranches?: PublicBranch[];
}

interface BranchOption {
  slug: string;
  name: string;
  territoryCode: string;
}

const FALLBACK_BRANCH_OPTIONS: BranchOption[] = [
  { slug: "guam-hq", name: "Guam Headquarters", territoryCode: "GU" },
  { slug: "saipan-marpac", name: "Saipan Branch (MarPac Inc.)", territoryCode: "MP" },
  { slug: "palau-shimbros", name: "Palau Branch (Shimbros International)", territoryCode: "PW" },
  {
    slug: "american-samoa-sopac",
    name: "American Samoa Branch (SoPac Inc.)",
    territoryCode: "AS",
  },
];

const DOOR_ICONS: Record<InquiryKind, LucideIcon> = {
  new_account: Building2,
  bulk_event: Truck,
  sponsorship: Sparkles,
  brand_partner: Handshake,
  general: Mail,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoCalendarDate(raw: string): boolean {
  const match = ISO_DATE_PATTERN.exec(raw);
  if (!match) return false;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

interface FormDraft {
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  organizationName: string;
  message: string;
  attested21Plus: boolean;
  sponsorshipScope: SponsorshipScope;
  eventDate: string;
  estimatedHeadcount: string;
  estimatedCases: string;
  eventName: string;
  businessType: string;
  brandPortfolio: string;
  territoryInterest: string;
}

const INITIAL_DRAFT: FormDraft = {
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  organizationName: "",
  message: "",
  attested21Plus: false,
  sponsorshipScope: "league_or_major_event",
  eventDate: "",
  estimatedHeadcount: "",
  estimatedCases: "",
  eventName: "",
  businessType: "",
  brandPortfolio: "",
  territoryInterest: "",
};

type FieldErrors = Partial<Record<string, string>>;

function readStoredDraft(): FormDraft {
  if (typeof window === "undefined") return INITIAL_DRAFT;
  try {
    const raw = window.sessionStorage.getItem(CONTACT_DRAFT_STORAGE_KEY);
    if (!raw) return INITIAL_DRAFT;
    const parsed = JSON.parse(raw) as Partial<Record<keyof FormDraft, unknown>>;
    if (!parsed || typeof parsed !== "object") return INITIAL_DRAFT;

    const sponsorshipScope: SponsorshipScope =
      parsed.sponsorshipScope === "individual_team" ? "individual_team" : "league_or_major_event";

    return {
      contactName: typeof parsed.contactName === "string" ? parsed.contactName : "",
      contactEmail: typeof parsed.contactEmail === "string" ? parsed.contactEmail : "",
      contactPhone: typeof parsed.contactPhone === "string" ? parsed.contactPhone : "",
      organizationName: typeof parsed.organizationName === "string" ? parsed.organizationName : "",
      message: typeof parsed.message === "string" ? parsed.message : "",
      attested21Plus: parsed.attested21Plus === true,
      sponsorshipScope,
      eventDate: typeof parsed.eventDate === "string" ? parsed.eventDate : "",
      estimatedHeadcount:
        typeof parsed.estimatedHeadcount === "string" ? parsed.estimatedHeadcount : "",
      estimatedCases: typeof parsed.estimatedCases === "string" ? parsed.estimatedCases : "",
      eventName: typeof parsed.eventName === "string" ? parsed.eventName : "",
      businessType: typeof parsed.businessType === "string" ? parsed.businessType : "",
      brandPortfolio: typeof parsed.brandPortfolio === "string" ? parsed.brandPortfolio : "",
      territoryInterest:
        typeof parsed.territoryInterest === "string" ? parsed.territoryInterest : "",
    };
  } catch {
    return INITIAL_DRAFT;
  }
}

function writeStoredDraft(draft: FormDraft): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CONTACT_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function clearStoredDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(CONTACT_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function isDraftPristine(draft: FormDraft): boolean {
  return (Object.keys(INITIAL_DRAFT) as Array<keyof FormDraft>).every(
    (key) => draft[key] === INITIAL_DRAFT[key],
  );
}

function normalizeBranchSlug(raw: string | null | undefined, options: BranchOption[]): string {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (cleaned && options.some((opt) => opt.slug === cleaned)) {
    return cleaned;
  }
  return options[0]?.slug ?? "guam-hq";
}

export function ContactPage({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBranches,
}: ContactPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [branchOptions, setBranchOptions] = useState<BranchOption[]>(() => {
    if (initialBranches && initialBranches.length > 0) {
      return initialBranches.map((branch) => ({
        slug: branch.slug,
        name: branch.name,
        territoryCode: branch.territory_code,
      }));
    }
    return FALLBACK_BRANCH_OPTIONS;
  });

  const activeDoor = normalizeInquiryDoor(searchParams.get("door"));
  const activeDoorMeta = getInquiryDoorMeta(activeDoor);
  const selectedBranchSlug = useMemo(
    () => normalizeBranchSlug(searchParams.get("branch"), branchOptions),
    [searchParams, branchOptions],
  );
  const selectedBranch =
    branchOptions.find((branch) => branch.slug === selectedBranchSlug) ?? branchOptions[0]!;

  const [draft, setDraft] = useState<FormDraft>(() => readStoredDraft());
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<SubmitPublicInquiryResponse | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  const formIdPrefix = useId();
  const turnstileSiteKey =
    typeof import.meta.env.VITE_TURNSTILE_SITE_KEY === "string"
      ? import.meta.env.VITE_TURNSTILE_SITE_KEY.trim()
      : "";
  const isPreviewBannerVisible = getPlatformMode() !== "production";

  useEffect(() => {
    if (skipRemoteFetch || (initialBranches && initialBranches.length > 0)) return;
    const controller = new AbortController();
    let active = true;

    void fetchPublicBranches(apiBaseUrl, controller.signal).then((result) => {
      if (!active || result.status !== "ok" || result.branches.length === 0) return;
      setBranchOptions(
        result.branches.map((branch) => ({
          slug: branch.slug,
          name: branch.name,
          territoryCode: branch.territory_code,
        })),
      );
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialBranches]);

  useEffect(() => {
    if (confirmation || isDraftPristine(draft)) {
      clearStoredDraft();
    } else {
      writeStoredDraft(draft);
    }
  }, [draft, confirmation]);

  useEffect(() => {
    if (!turnstileSiteKey || !turnstileRef.current) return;
    let cancelled = false;
    const container = turnstileRef.current;

    void renderTurnstileWidget(container, {
      sitekey: turnstileSiteKey,
      callback: (token: string) => setTurnstileToken(token),
      "expired-callback": () => setTurnstileToken(""),
      "error-callback": () => setTurnstileToken(""),
    })
      .then((widgetId) => {
        if (cancelled) {
          removeTurnstileWidget(widgetId);
          return;
        }
        turnstileWidgetIdRef.current = widgetId;
      })
      .catch(() => {
        if (!cancelled) {
          setTurnstileToken("");
        }
      });

    return () => {
      cancelled = true;
      const widgetId = turnstileWidgetIdRef.current;
      turnstileWidgetIdRef.current = null;
      if (widgetId) {
        removeTurnstileWidget(widgetId);
      }
    };
  }, [turnstileSiteKey]);

  function updateSearchParam(nextDoor: InquiryKind, nextBranch: string) {
    const next = new URLSearchParams(searchParams);
    next.set("door", nextDoor);
    next.set("branch", nextBranch);
    setSearchParams(next, { replace: true });
  }

  function handleDoorSelect(door: InquiryKind) {
    setFormBannerError(null);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.attested_21_plus;
      delete next.sponsorship_scope;
      delete next.eventDate;
      delete next.estimatedHeadcount;
      delete next.estimatedCases;
      return next;
    });
    updateSearchParam(door, selectedBranchSlug);
  }

  function handleBranchSelect(branchSlug: string) {
    setFormBannerError(null);
    updateSearchParam(activeDoor, branchSlug);
  }

  function updateField<K extends keyof FormDraft>(key: K, value: FormDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function validateLocally(): FieldErrors {
    const errors: FieldErrors = {};

    if (draft.contactName.trim().length === 0) {
      errors.contactName = "Enter your full name so our team knows who to ask for.";
    }

    const email = draft.contactEmail.trim();
    if (email.length === 0) {
      errors.contactEmail = "Enter an email address so we can reply.";
    } else if (!EMAIL_PATTERN.test(email)) {
      errors.contactEmail = "Enter a valid email address (for example, name@company.com).";
    }

    if (draft.message.trim().length < 3) {
      errors.message = "Add a brief message so the right island team can help you.";
    }

    if (activeDoor === "bulk_event" && !draft.attested21Plus) {
      errors.attested_21_plus =
        "Confirm that you are 21 or older before submitting a bulk or event beverage inquiry.";
    }

    if (activeDoor === "bulk_event") {
      const rawDate = draft.eventDate.trim();
      if (rawDate.length === 0) {
        errors.eventDate = "Select an event date for your bulk or event beverage inquiry.";
      } else if (!isValidIsoCalendarDate(rawDate)) {
        errors.eventDate = "Enter a valid calendar date (YYYY-MM-DD).";
      }

      const rawHeadcount = draft.estimatedHeadcount.trim();
      if (rawHeadcount.length === 0) {
        errors.estimatedHeadcount = "Enter the estimated headcount (1 to 100,000 guests).";
      } else if (!/^\d+$/.test(rawHeadcount)) {
        errors.estimatedHeadcount = "Enter a whole number between 1 and 100,000.";
      } else {
        const parsedHeadcount = Number.parseInt(rawHeadcount, 10);
        if (parsedHeadcount < 1 || parsedHeadcount > 100_000) {
          errors.estimatedHeadcount = "Enter a whole number between 1 and 100,000.";
        }
      }

      const rawCases = draft.estimatedCases.trim();
      if (rawCases.length > 0) {
        if (!/^\d+$/.test(rawCases)) {
          errors.estimatedCases = "Enter a whole number of estimated cases.";
        } else {
          const parsedCases = Number.parseInt(rawCases, 10);
          if (parsedCases < 1 || parsedCases > 100_000) {
            errors.estimatedCases = "Enter a whole number between 1 and 100,000.";
          }
        }
      }
    }

    return errors;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormBannerError(null);

    const localErrors = validateLocally();
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setFormBannerError("Please fix the highlighted fields below and submit again.");
      return;
    }

    const details: Record<string, string | number> = {};
    if (activeDoor === "new_account" && draft.businessType.trim()) {
      details.business_type = draft.businessType.trim();
    }
    if (activeDoor === "bulk_event") {
      if (draft.eventDate.trim()) details.event_date = draft.eventDate.trim();
      if (draft.estimatedHeadcount.trim()) {
        details.estimated_headcount = Number.parseInt(draft.estimatedHeadcount.trim(), 10);
      }
      if (draft.estimatedCases.trim()) {
        details.estimated_cases = Number.parseInt(draft.estimatedCases.trim(), 10);
      }
      if (draft.eventName.trim()) details.event_name = draft.eventName.trim();
    }
    if (activeDoor === "sponsorship") {
      details.sponsorship_scope = draft.sponsorshipScope;
      if (draft.eventName.trim()) details.event_name = draft.eventName.trim();
      if (draft.eventDate.trim()) details.event_date = draft.eventDate.trim();
    }
    if (activeDoor === "brand_partner") {
      if (draft.brandPortfolio.trim()) details.brand_portfolio = draft.brandPortfolio.trim();
      if (draft.territoryInterest.trim()) {
        details.territory_interest = draft.territoryInterest.trim();
      }
    }

    setSubmitting(true);
    const result = await submitPublicInquiry(
      {
        kind: activeDoor,
        branch_slug: selectedBranchSlug,
        contact_name: draft.contactName.trim(),
        contact_email: draft.contactEmail.trim(),
        contact_phone: draft.contactPhone.trim() || undefined,
        organization_name: draft.organizationName.trim() || undefined,
        message: draft.message.trim(),
        attested_21_plus: activeDoor === "bulk_event" ? draft.attested21Plus : false,
        sponsorship_scope: activeDoor === "sponsorship" ? draft.sponsorshipScope : undefined,
        details_json: details,
        turnstile_token: turnstileToken || undefined,
      },
      apiBaseUrl,
    );
    setSubmitting(false);

    if (result.status === "error") {
      setTurnstileToken("");
      resetTurnstileWidget(turnstileWidgetIdRef.current);

      const mappedErrors: FieldErrors = {};
      if (result.details) {
        if (result.details.contact_name?.[0])
          mappedErrors.contactName = result.details.contact_name[0];
        if (result.details.contact_email?.[0]) {
          mappedErrors.contactEmail = result.details.contact_email[0];
        }
        if (result.details.message?.[0]) mappedErrors.message = result.details.message[0];
        if (result.details.attested_21_plus?.[0]) {
          mappedErrors.attested_21_plus = result.details.attested_21_plus[0];
        }
        if (result.details.sponsorship_scope?.[0]) {
          mappedErrors.sponsorship_scope = result.details.sponsorship_scope[0];
        }
        if (result.details.event_date?.[0]) {
          mappedErrors.eventDate = result.details.event_date[0];
        }
        if (result.details.estimated_headcount?.[0]) {
          mappedErrors.estimatedHeadcount = result.details.estimated_headcount[0];
        } else if (result.details.headcount?.[0]) {
          mappedErrors.estimatedHeadcount = result.details.headcount[0];
        }
        if (result.details.estimated_cases?.[0]) {
          mappedErrors.estimatedCases = result.details.estimated_cases[0];
        }
      }
      setFieldErrors(mappedErrors);
      setFormBannerError(result.message);
      return;
    }

    clearStoredDraft();
    setDraft(INITIAL_DRAFT);
    setTurnstileToken("");
    setFieldErrors({});
    setFormBannerError(null);
    setConfirmation(result.data);
  }

  function handleResetForNewInquiry() {
    clearStoredDraft();
    setConfirmation(null);
    setDraft(INITIAL_DRAFT);
    setFieldErrors({});
    setFormBannerError(null);
    setTurnstileToken("");
    resetTurnstileWidget(turnstileWidgetIdRef.current);
  }

  return (
    <div className="bg-white" data-testid="contact-page">
      {/* Direction B Header Band */}
      <section className="bg-[#121212] py-10 text-white sm:py-14">
        <div className="ambros-wrap space-y-5">
          <div className="max-w-3xl space-y-3">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              Contact · 5-Door Routed Inquiry Desk
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.25rem,5.2vw,4rem)] font-bold uppercase leading-[0.94] text-white">
              Contact Ambros Inc<span style={{ color: "var(--ambros-crimson)" }}>.</span>
            </h1>
            <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-[#d5d2cc]">
              Choose the right inquiry door and Oceania branch below so your request routes directly
              to the team covering your island.
            </p>
          </div>

          {/* Mobile Horizontal Scroll Chips (UI-01: single row, never flex-wrap) */}
          <div className="lg:hidden">
            <div
              data-scroll-row="true"
              role="tablist"
              aria-label="Inquiry doors"
              className="-mx-4 flex flex-nowrap gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]"
            >
              {INQUIRY_DOORS.map((door) => {
                const Icon = DOOR_ICONS[door.kind];
                const isSelected = door.kind === activeDoor;
                return (
                  <button
                    key={door.kind}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`door-chip-${door.kind}`}
                    onClick={() => handleDoorSelect(door.kind)}
                    className={`ambros-press inline-flex shrink-0 min-h-11 items-center gap-2 whitespace-nowrap rounded-[2px] border px-3.5 py-2 text-[13.5px] font-semibold transition-colors ${
                      isSelected
                        ? "border-[#e22526] bg-[#e22526] text-white"
                        : "border-white/25 bg-white/5 text-[#e6e4df] hover:border-white/50"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{door.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Desktop 5-Door Selector Cards */}
          <div
            role="tablist"
            aria-label="Inquiry doors desktop"
            className="hidden lg:grid lg:grid-cols-5 lg:gap-3"
          >
            {INQUIRY_DOORS.map((door, idx) => {
              const Icon = DOOR_ICONS[door.kind];
              const isSelected = door.kind === activeDoor;
              return (
                <button
                  key={door.kind}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`door-card-${door.kind}`}
                  onClick={() => handleDoorSelect(door.kind)}
                  className={`ambros-press flex flex-col items-start gap-2 rounded-[2px] border p-4 text-left transition-colors ${
                    isSelected
                      ? "border-[#e22526] bg-white text-[#121212]"
                      : "border-white/15 bg-white/5 text-white hover:border-white/40"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className="ambros-display text-[12px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: "var(--ambros-crimson)" }}
                    >
                      0{idx + 1}
                    </span>
                    <Icon
                      className={`h-4 w-4 ${isSelected ? "text-[#e22526]" : "text-[#d5d2cc]"}`}
                      aria-hidden="true"
                    />
                  </div>
                  <span className="ambros-display text-[15px] font-bold uppercase leading-tight tracking-[0.04em]">
                    {door.title}
                  </span>
                  <span
                    className={`text-[12.5px] leading-snug ${isSelected ? "text-[#5f5c57]" : "text-[#b5b1a8]"}`}
                  >
                    {door.teamLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Form / Confirmation Body (UI-08 consistent top padding below header band) */}
      <section className="py-10 sm:py-14">
        <div className="ambros-wrap">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Primary Column */}
            <div className="lg:col-span-8">
              {confirmation && (
                <div
                  data-testid="inquiry-confirmation"
                  className="rounded-[2px] border-2 border-[#121212] bg-white p-6 sm:p-8 space-y-6"
                >
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className="mt-0.5 h-7 w-7 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em] text-emerald-800">
                        Inquiry Logged &amp; Routed
                      </p>
                      <h2 className="ambros-display m-0 text-[clamp(1.7rem,3.5vw,2.4rem)] font-bold uppercase leading-tight text-[#121212]">
                        Reference {confirmation.public_reference}
                      </h2>
                    </div>
                  </div>

                  {confirmation.preview_mode && (
                    <div
                      data-testid="inquiry-preview-confirmation-notice"
                      className="rounded-[2px] border-l-4 border-[#e22526] bg-[#f6f5f2] p-4 text-[14.5px] leading-[1.55] text-[#121212]"
                    >
                      <p className="m-0 font-semibold">{confirmation.confirmation_message}</p>
                    </div>
                  )}

                  {!confirmation.preview_mode && (
                    <p className="m-0 text-[15.5px] leading-[1.6] text-[#2a2927]">
                      {confirmation.confirmation_message}
                    </p>
                  )}

                  <dl className="m-0 grid grid-cols-1 gap-4 rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-5 sm:grid-cols-3">
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                        Reference ID
                      </dt>
                      <dd className="m-0 mt-1 font-mono text-[14px] font-bold text-[#121212]">
                        {confirmation.public_reference}
                      </dd>
                    </div>
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                        Routed Team
                      </dt>
                      <dd className="m-0 mt-1 text-[14.5px] font-semibold text-[#121212]">
                        {confirmation.assigned_team_label ?? activeDoorMeta.teamLabel}
                      </dd>
                    </div>
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#5f5c57]">
                        Oceania Branch
                      </dt>
                      <dd className="m-0 mt-1 text-[14.5px] font-semibold text-[#121212]">
                        {confirmation.branch_name ?? selectedBranch.name}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={handleResetForNewInquiry}
                      className="ambros-btn ambros-btn--red h-[44px] px-5 text-[14px]"
                    >
                      Submit Another Inquiry
                    </button>
                    <Link
                      to={`/oceania/${confirmation.branch_slug}`}
                      className="ambros-btn ambros-btn--line h-[44px] px-4 text-[14px]"
                    >
                      <span>View {confirmation.branch_name ?? selectedBranch.name}</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              )}
              <form
                onSubmit={(e) => void handleSubmit(e)}
                noValidate
                hidden={Boolean(confirmation)}
                data-testid="inquiry-form"
                className={
                  confirmation
                    ? "hidden"
                    : "rounded-[2px] border border-[#e4e2dd] bg-white p-6 sm:p-8 space-y-6"
                }
              >
                {/* Active Door Summary */}
                <div className="space-y-1.5 border-b border-[#e4e2dd] pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: "var(--ambros-crimson)" }}
                    >
                      Routed To: {activeDoorMeta.teamLabel}
                    </p>
                    <span className="rounded-[2px] bg-[#f6f5f2] px-2.5 py-1 text-[12px] font-semibold text-[#45433f]">
                      {selectedBranch.name}
                    </span>
                  </div>
                  <h2 className="ambros-display m-0 text-[clamp(1.6rem,3vw,2.1rem)] font-bold uppercase leading-tight text-[#121212]">
                    {activeDoorMeta.title}
                  </h2>
                  <p className="m-0 text-[15px] leading-[1.55] text-[#5f5c57]">
                    {activeDoorMeta.summary}
                  </p>
                </div>

                {isPreviewBannerVisible && (
                  <div
                    data-testid="contact-preview-banner"
                    className="flex items-start gap-2.5 rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] px-4 py-3 text-[13.5px] text-[#2a2927]"
                  >
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#e22526]" aria-hidden="true" />
                    <p className="m-0">
                      <strong>Preview — Demo Mode:</strong> Test inquiries are stored encrypted and
                      routed to our preview sandbox inbox (not sent to Ambros Inc. Sales or
                      Operations).
                    </p>
                  </div>
                )}

                {/* Branch Selector */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${formIdPrefix}-branch`}
                    className="block text-[14px] font-semibold text-[#121212]"
                  >
                    Oceania Branch / Island Desk <span className="text-[#e22526]">*</span>
                  </label>
                  <select
                    id={`${formIdPrefix}-branch`}
                    name="branch_slug"
                    value={selectedBranchSlug}
                    onChange={(e) => handleBranchSelect(e.target.value)}
                    className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212] focus:border-[#121212] focus:outline-none"
                  >
                    {branchOptions.map((branch) => (
                      <option key={branch.slug} value={branch.slug}>
                        {branch.name} ({branch.territoryCode})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Door-Specific Fields: Sponsorship Scope */}
                {activeDoor === "sponsorship" && (
                  <fieldset
                    data-testid="sponsorship-scope-fieldset"
                    className="space-y-3 rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-4 sm:p-5"
                  >
                    <legend className="ambros-display px-1 text-[13px] font-bold uppercase tracking-[0.14em] text-[#121212]">
                      Sponsorship Scope <span className="text-[#e22526]">*</span>
                    </legend>
                    <p className="m-0 text-[13.5px] leading-[1.55] text-[#45433f]">
                      Ambros Inc. and our supplier partners focus community sponsorships on
                      island-wide leagues and major community events. Individual team requests are
                      still received and flagged for review by our Marketing &amp; Community desk.
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-[2px] border p-3.5 transition-colors ${
                          draft.sponsorshipScope === "league_or_major_event"
                            ? "border-[#121212] bg-white"
                            : "border-[#dfdcd6] bg-white/70"
                        }`}
                      >
                        <input
                          type="radio"
                          name="sponsorship_scope"
                          value="league_or_major_event"
                          checked={draft.sponsorshipScope === "league_or_major_event"}
                          onChange={() => updateField("sponsorshipScope", "league_or_major_event")}
                          className="mt-1 h-4 w-4 accent-[#e22526]"
                        />
                        <span className="space-y-0.5 text-[14px]">
                          <span className="block font-semibold text-[#121212]">
                            League or Major Community Event
                          </span>
                          <span className="block text-[12.5px] text-[#5f5c57]">
                            Island-wide leagues, tournaments, charity drives, or public festivals.
                          </span>
                        </span>
                      </label>

                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-[2px] border p-3.5 transition-colors ${
                          draft.sponsorshipScope === "individual_team"
                            ? "border-[#e22526] bg-white"
                            : "border-[#dfdcd6] bg-white/70"
                        }`}
                      >
                        <input
                          type="radio"
                          name="sponsorship_scope"
                          value="individual_team"
                          checked={draft.sponsorshipScope === "individual_team"}
                          onChange={() => updateField("sponsorshipScope", "individual_team")}
                          className="mt-1 h-4 w-4 accent-[#e22526]"
                        />
                        <span className="space-y-0.5 text-[14px]">
                          <span className="block font-semibold text-[#121212]">
                            Individual Team Request
                          </span>
                          <span className="block text-[12.5px] text-[#5f5c57]">
                            Single-team uniforms, travel, or roster sponsorship (flagged for
                            guideline review).
                          </span>
                        </span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-sponsorship-event-name`}
                          className="block text-[13.5px] font-semibold text-[#121212]"
                        >
                          Event or League Name (Optional)
                        </label>
                        <input
                          id={`${formIdPrefix}-sponsorship-event-name`}
                          type="text"
                          value={draft.eventName}
                          onChange={(e) => updateField("eventName", e.target.value)}
                          placeholder="e.g., Island Summer Softball League"
                          className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2 text-[16px] text-[#121212]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-sponsorship-event-date`}
                          className="block text-[13.5px] font-semibold text-[#121212]"
                        >
                          Target Event Date (Optional)
                        </label>
                        <input
                          id={`${formIdPrefix}-sponsorship-event-date`}
                          type="date"
                          value={draft.eventDate}
                          onChange={(e) => updateField("eventDate", e.target.value)}
                          className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2 text-[16px] text-[#121212]"
                        />
                      </div>
                    </div>
                  </fieldset>
                )}

                {/* Door-Specific Fields: Bulk / Event Beverage Order */}
                {activeDoor === "bulk_event" && (
                  <div
                    data-testid="bulk-event-details-panel"
                    className="space-y-4 rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-4 sm:p-5"
                  >
                    <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-[#121212]">
                      Event &amp; Order Details
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-event-date`}
                          className="block text-[13.5px] font-semibold text-[#121212]"
                        >
                          Event Date <span className="text-[#e22526]">*</span>
                        </label>
                        <input
                          id={`${formIdPrefix}-event-date`}
                          type="date"
                          required
                          value={draft.eventDate}
                          onChange={(e) => updateField("eventDate", e.target.value)}
                          aria-invalid={Boolean(fieldErrors.eventDate)}
                          className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3 py-2 text-[16px] text-[#121212]"
                        />
                        {fieldErrors.eventDate && (
                          <p
                            data-testid="bulk-event-date-error"
                            className="m-0 text-[13px] font-medium text-[#c31e1f]"
                          >
                            {fieldErrors.eventDate}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-headcount`}
                          className="block text-[13.5px] font-semibold text-[#121212]"
                        >
                          Estimated Headcount <span className="text-[#e22526]">*</span>
                        </label>
                        <input
                          id={`${formIdPrefix}-headcount`}
                          type="text"
                          inputMode="numeric"
                          required
                          value={draft.estimatedHeadcount}
                          onChange={(e) => updateField("estimatedHeadcount", e.target.value)}
                          placeholder="e.g., 150"
                          aria-invalid={Boolean(fieldErrors.estimatedHeadcount)}
                          className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3 py-2 text-[16px] text-[#121212]"
                        />
                        {fieldErrors.estimatedHeadcount && (
                          <p
                            data-testid="bulk-event-headcount-error"
                            className="m-0 text-[13px] font-medium text-[#c31e1f]"
                          >
                            {fieldErrors.estimatedHeadcount}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-cases`}
                          className="block text-[13.5px] font-semibold text-[#121212]"
                        >
                          Estimated Cases
                        </label>
                        <input
                          id={`${formIdPrefix}-cases`}
                          type="text"
                          inputMode="numeric"
                          value={draft.estimatedCases}
                          onChange={(e) => updateField("estimatedCases", e.target.value)}
                          placeholder="e.g., 25"
                          aria-invalid={Boolean(fieldErrors.estimatedCases)}
                          className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3 py-2 text-[16px] text-[#121212]"
                        />
                        {fieldErrors.estimatedCases && (
                          <p className="m-0 text-[13px] font-medium text-[#c31e1f]">
                            {fieldErrors.estimatedCases}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Required 21+ Attestation Checkbox */}
                    <div className="space-y-1.5 rounded-[2px] border border-[#121212]/20 bg-white p-3.5">
                      <label className="flex cursor-pointer items-start gap-3 text-[14px] leading-snug text-[#121212]">
                        <input
                          type="checkbox"
                          name="attested_21_plus"
                          data-testid="bulk-event-21-plus-checkbox"
                          checked={draft.attested21Plus}
                          onChange={(e) => {
                            updateField("attested21Plus", e.target.checked);
                            setFieldErrors((prev) => {
                              const next = { ...prev };
                              delete next.attested_21_plus;
                              return next;
                            });
                          }}
                          aria-invalid={Boolean(fieldErrors.attested_21_plus)}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-[#e22526]"
                        />
                        <span>
                          <strong>21+ Age Attestation (Required):</strong> I confirm that I am 21
                          years of age or older and authorized to inquire about bulk or event
                          beverage orders.
                        </span>
                      </label>
                      {fieldErrors.attested_21_plus && (
                        <p
                          role="alert"
                          data-testid="bulk-event-21-plus-error"
                          className="m-0 pl-8 text-[13px] font-semibold text-[#c31e1f]"
                        >
                          {fieldErrors.attested_21_plus}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Door-Specific Fields: New Business Account */}
                {activeDoor === "new_account" && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-business-type`}
                      className="block text-[14px] font-semibold text-[#121212]"
                    >
                      Business Type (Optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-business-type`}
                      type="text"
                      value={draft.businessType}
                      onChange={(e) => updateField("businessType", e.target.value)}
                      placeholder="e.g., Restaurant, Retail Store, Hotel, Bar, Grocery"
                      className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                    />
                  </div>
                )}

                {/* Door-Specific Fields: Brand Partner / Supplier */}
                {activeDoor === "brand_partner" && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`${formIdPrefix}-brand-portfolio`}
                        className="block text-[14px] font-semibold text-[#121212]"
                      >
                        Brand / Product Portfolio (Optional)
                      </label>
                      <input
                        id={`${formIdPrefix}-brand-portfolio`}
                        type="text"
                        value={draft.brandPortfolio}
                        onChange={(e) => updateField("brandPortfolio", e.target.value)}
                        placeholder="e.g., Non-Alcoholic Beverages, Spirits, Household"
                        className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`${formIdPrefix}-territory-interest`}
                        className="block text-[14px] font-semibold text-[#121212]"
                      >
                        Target Territories (Optional)
                      </label>
                      <input
                        id={`${formIdPrefix}-territory-interest`}
                        type="text"
                        value={draft.territoryInterest}
                        onChange={(e) => updateField("territoryInterest", e.target.value)}
                        placeholder="e.g., Guam, CNMI, Palau, American Samoa, FSM"
                        className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                      />
                    </div>
                  </div>
                )}

                {/* Contact Info Grid */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-name`}
                      className="block text-[14px] font-semibold text-[#121212]"
                    >
                      Your Name <span className="text-[#e22526]">*</span>
                    </label>
                    <input
                      id={`${formIdPrefix}-name`}
                      name="contact_name"
                      type="text"
                      autoComplete="name"
                      required
                      value={draft.contactName}
                      onChange={(e) => updateField("contactName", e.target.value)}
                      aria-invalid={Boolean(fieldErrors.contactName)}
                      className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                    />
                    {fieldErrors.contactName && (
                      <p className="m-0 text-[13px] font-medium text-[#c31e1f]">
                        {fieldErrors.contactName}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-email`}
                      className="block text-[14px] font-semibold text-[#121212]"
                    >
                      Email Address <span className="text-[#e22526]">*</span>
                    </label>
                    <input
                      id={`${formIdPrefix}-email`}
                      name="contact_email"
                      type="email"
                      autoComplete="email"
                      required
                      value={draft.contactEmail}
                      onChange={(e) => updateField("contactEmail", e.target.value)}
                      aria-invalid={Boolean(fieldErrors.contactEmail)}
                      className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                    />
                    {fieldErrors.contactEmail && (
                      <p className="m-0 text-[13px] font-medium text-[#c31e1f]">
                        {fieldErrors.contactEmail}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-phone`}
                      className="block text-[14px] font-semibold text-[#121212]"
                    >
                      Phone Number (Optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-phone`}
                      name="contact_phone"
                      type="tel"
                      autoComplete="tel"
                      value={draft.contactPhone}
                      onChange={(e) => updateField("contactPhone", e.target.value)}
                      className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-org`}
                      className="block text-[14px] font-semibold text-[#121212]"
                    >
                      Business or Organization (Optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-org`}
                      name="organization_name"
                      type="text"
                      autoComplete="organization"
                      value={draft.organizationName}
                      onChange={(e) => updateField("organizationName", e.target.value)}
                      className="block w-full min-h-11 rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] text-[#121212]"
                    />
                  </div>
                </div>

                {/* Message */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${formIdPrefix}-message`}
                    className="block text-[14px] font-semibold text-[#121212]"
                  >
                    How Can We Help? <span className="text-[#e22526]">*</span>
                  </label>
                  <textarea
                    id={`${formIdPrefix}-message`}
                    name="message"
                    rows={5}
                    required
                    value={draft.message}
                    onChange={(e) => updateField("message", e.target.value)}
                    placeholder={activeDoorMeta.messagePlaceholder}
                    aria-invalid={Boolean(fieldErrors.message)}
                    className="block w-full rounded-[2px] border border-[#cfccc6] bg-white px-3.5 py-2.5 text-[16px] leading-[1.55] text-[#121212]"
                  />
                  {fieldErrors.message && (
                    <p className="m-0 text-[13px] font-medium text-[#c31e1f]">
                      {fieldErrors.message}
                    </p>
                  )}
                </div>

                {/* Turnstile Container */}
                <div
                  data-testid="turnstile-container"
                  className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] px-4 py-3"
                >
                  {turnstileSiteKey ? (
                    <div ref={turnstileRef} />
                  ) : (
                    <p className="m-0 flex items-center gap-2 text-[13px] text-[#5f5c57]">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-[#121212]" aria-hidden="true" />
                      <span>
                        Protected inquiry desk. Contact details are encrypted at rest and routed
                        only to authorized staff for {selectedBranch.name}.
                      </span>
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    data-testid="inquiry-submit-btn"
                    className="ambros-btn ambros-btn--red min-w-[200px] disabled:opacity-60"
                  >
                    <span>{submitting ? "Sending Inquiry…" : "Send Inquiry"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <Link
                    to="/privacy"
                    className="text-[13.5px] font-medium text-[#5f5c57] underline underline-offset-2 hover:text-[#121212]"
                  >
                    Privacy Policy
                  </Link>
                </div>

                {/* Reserved error banner below submit button (UI-07: prevents submit button shift) */}
                <div aria-live="polite" className="min-h-[56px]">
                  {formBannerError && (
                    <div
                      role="alert"
                      data-testid="inquiry-form-error"
                      className="flex items-start gap-2 rounded-[2px] border border-[#e22526]/40 bg-[#fdf2f2] px-3.5 py-2.5 text-[14px] font-medium text-[#991b1b]"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{formBannerError}</span>
                    </div>
                  )}
                </div>
              </form>
            </div>

            {/* Sidebar: Island Desk Directory & Routing Guide */}
            <aside className="lg:col-span-4 space-y-6">
              <div className="rounded-[2px] border border-[#e4e2dd] bg-[#f6f5f2] p-6 space-y-4">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--ambros-crimson)" }}
                >
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  <span>Oceania Island Hubs</span>
                </p>
                <p className="m-0 text-[14.5px] leading-[1.55] text-[#45433f]">
                  Need local warehouse hours, delivery cutoffs, or holiday alerts before sending a
                  message? Visit your island hub directly.
                </p>
                <ul className="m-0 list-none space-y-2 p-0">
                  {OCEANIA_HUB_LINKS.map((hub) => (
                    <li key={hub.slug}>
                      <Link
                        to={`/oceania/${hub.slug}`}
                        className="flex items-center justify-between rounded-[2px] border border-[#e4e2dd] bg-white px-3.5 py-2.5 text-[14.5px] font-semibold text-[#121212] no-underline hover:border-[#121212]"
                      >
                        <span>{hub.label}</span>
                        <ArrowRight className="h-4 w-4 text-[#e22526]" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-[2px] border border-[#e4e2dd] bg-white p-6 space-y-3">
                <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-[#121212]">
                  Looking for Careers?
                </p>
                <p className="m-0 text-[14px] leading-[1.55] text-[#5f5c57]">
                  Employment applications are handled separately through our private HR Careers
                  portal so applicant details stay protected.
                </p>
                <Link
                  to="/careers"
                  className="ambros-btn ambros-btn--line h-[42px] px-4 text-[13.5px]"
                >
                  <span>Explore Open Roles</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              <div>
                <Link to="/" className="ambros-btn ambros-btn--line h-[42px] px-4 text-[13.5px]">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Return to Home</span>
                </Link>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
