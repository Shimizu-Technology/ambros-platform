import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getPlatformMode } from "../lib/siteSettings";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useHydrated } from "../lib/hydration";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  Globe,
  Handshake,
  Info,
  Mail,
  PhoneCall,
  Send,
  ShieldCheck,
  Sparkles,
  Truck,
  type LucideIcon,
} from "lucide-react";
import {
  INQUIRY_DOORS,
  getInquiryDoorMeta,
  inquiryDesk,
  normalizeInquiryDoor,
  submitPublicInquiry,
  type InquiryKind,
  type SponsorshipScope,
  type SubmitPublicInquiryResponse,
} from "../lib/inquiries";
import { OCEANIA_HUB_LINKS, fetchPublicBranches, type PublicBranch } from "../lib/oceania";
import { telHref, useContactDesks, type PublicContactDesk } from "../lib/contactDesks";
import { ContactDeskDirectory } from "../components/ContactDeskDirectory";
import {
  forgetTurnstileScript,
  removeTurnstileWidget,
  renderTurnstileWidget,
  resetTurnstileWidget,
} from "../lib/turnstile";
import { ChipRow } from "../components/ChipRow";
import { askForDesk } from "../lib/brandDesks";
import { cleanTopic, inquiryMessage } from "../lib/brandInquiry";
import { usePageTitle } from "../lib/pageTitle";
import { FormErrorSummary } from "../components/FormErrorSummary";

export const CONTACT_DRAFT_PREFIX = "ambros_contact_draft_v2:";

interface ContactPageProps {
  apiBaseUrl?: string;
  skipRemoteFetch?: boolean;
  initialBranches?: PublicBranch[];
  initialContactDesks?: PublicContactDesk[];
}

interface BranchOption {
  slug: string;
  name: string;
  territoryCode: string;
  phone?: string | null;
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

function draftKey(params: URLSearchParams, door: InquiryKind, branch: string) {
  const context = new URLSearchParams({ door, branch });
  for (const field of ["market", "brand", "q"]) {
    const value = cleanTopic(params.get(field));
    if (value) context.set(field, value);
  }
  return CONTACT_DRAFT_PREFIX + context.toString();
}

// Restore the original destination along with the text, never transplant a
// message into a new form. Only drafts edited by the visitor are stored.
function earlierDraft(current: string) {
  try {
    let latest = 0;
    let earlier: URLSearchParams | undefined;
    for (const key of Object.keys(window.sessionStorage)) {
      if (key === current || !key.startsWith(CONTACT_DRAFT_PREFIX)) continue;
      const raw = window.sessionStorage.getItem(key);
      if (!raw) continue;
      const saved = JSON.parse(raw);
      if (typeof saved?.savedAt !== "number" || saved.savedAt <= latest) continue;
      latest = saved.savedAt;
      earlier = new URLSearchParams(key.slice(CONTACT_DRAFT_PREFIX.length));
      if (typeof saved.desk === "string") earlier.set("desk", saved.desk);
    }
    if (!earlier) return;
    const topic = getInquiryDoorMeta(normalizeInquiryDoor(earlier.get("door"))).shortLabel;
    const island =
      earlier.get("market") ||
      OCEANIA_HUB_LINKS.find((hub) => hub.slug === earlier.get("branch"))?.label;
    const subject = earlier.get("brand") || earlier.get("q");
    return { params: earlier, label: [subject, island, topic].filter(Boolean).join(" · ") };
  } catch {
    return;
  }
}

function readStoredDraft(key: string): FormDraft {
  if (typeof window === "undefined") return INITIAL_DRAFT;
  try {
    const raw = window.sessionStorage.getItem(key);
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

function writeStoredDraft(key: string, draft: FormDraft, desk: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ ...draft, desk, savedAt: Date.now() }));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function clearStoredDraft(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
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

export function ContactPage(props: ContactPageProps) {
  const ready = useHydrated();
  const { search } = useLocation();
  usePageTitle("Contact");
  const contactDesks = useContactDesks({
    apiBaseUrl: props.apiBaseUrl,
    skipRemoteFetch: props.skipRemoteFetch,
    initialDesks: props.initialContactDesks,
  });
  // The directory renders nothing once it loads empty (loading and error states still show).
  const hasDeskDirectory = !(contactDesks.status === "ok" && contactDesks.desks.length === 0);

  return (
    <div data-testid="contact-page">
      <section className="page-band text-ink">
        <div className="ambros-wrap space-y-5">
          <div className="grid max-w-3xl gap-4">
            <p
              className="ambros-display m-0 text-[13.5px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--red-ink)" }}
            >
              Contact
            </p>
            <h1 className="ambros-display m-0 text-[clamp(2.25rem,5.2vw,4rem)] font-bold uppercase leading-[0.94] text-ink">
              Contact Ambros Inc.
            </h1>
            <p className="m-0 max-w-[60ch] text-[16.5px] leading-[1.6] text-ink-2">
              Tell us what you need and which island you&rsquo;re on, and your message goes straight
              to the team that can help.
            </p>
          </div>

          {/* Two clear paths right under the intro, so neither is buried below the other. A
              pair of actions: one line where it fits, stacked full-width on phones, never
              half-hidden off the edge of a scrolling row. */}
          {ready ? (
            <nav
              aria-label="Ways to reach us"
              className="contact-paths"
              data-testid="contact-paths"
            >
              {/* No desks published: the directory renders nothing, so there is nowhere to go. */}
              {hasDeskDirectory ? (
                <Link to={{ search, hash: "#who-to-contact" }} data-testid="contact-path-desks">
                  <PhoneCall className="h-4 w-4 shrink-0 text-red-ink" aria-hidden="true" />
                  <span>Find the right desk</span>
                  <ArrowDown className="contact-path-arrow" aria-hidden="true" />
                </Link>
              ) : null}
              <Link to={{ search, hash: "#inquiry-form" }} data-testid="contact-path-message">
                <Send className="h-4 w-4 shrink-0 text-red-ink" aria-hidden="true" />
                <span>Send us a message</span>
                <ArrowDown className="contact-path-arrow" aria-hidden="true" />
              </Link>
            </nav>
          ) : null}
        </div>
      </section>

      {/* The draft key depends on the full URL. Mount once the browser has supplied it. */}
      {ready ? (
        <ContactContent {...props} contactDesks={contactDesks} />
      ) : (
        <div className="min-h-screen" aria-busy="true" />
      )}
    </div>
  );
}

function ContactContent({
  apiBaseUrl,
  skipRemoteFetch = false,
  initialBranches,
  contactDesks,
}: ContactPageProps & { contactDesks: ReturnType<typeof useContactDesks> }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [branchOptions, setBranchOptions] = useState<BranchOption[]>(() => {
    if (initialBranches && initialBranches.length > 0) {
      return initialBranches.map((branch) => ({
        slug: branch.slug,
        name: branch.name,
        territoryCode: branch.territory_code,
        phone: branch.phone,
      }));
    }
    return FALLBACK_BRANCH_OPTIONS;
  });

  const activeDoor = normalizeInquiryDoor(searchParams.get("door"));
  const activeDoorMeta = getInquiryDoorMeta(activeDoor);
  const market = cleanTopic(searchParams.get("market"));
  const selectedBranchSlug = market
    ? "guam-hq"
    : normalizeBranchSlug(searchParams.get("branch"), branchOptions);
  const selectedBranch =
    branchOptions.find((branch) => branch.slug === selectedBranchSlug) ??
    FALLBACK_BRANCH_OPTIONS[0]!;

  const key = draftKey(searchParams, activeDoor, selectedBranchSlug);
  const [currentKey, setCurrentKey] = useState(key);
  const [draft, setDraft] = useState<FormDraft>(() => readStoredDraft(key));
  const earlier = useMemo(() => earlierDraft(key), [key]);
  const deskSlug = searchParams.get("desk");
  const requestedDesk = inquiryDesk(contactDesks.desks, selectedBranchSlug, activeDoor, deskSlug);
  const destination = requestedDesk?.name ?? selectedBranch.name;
  const officePhone = telHref(selectedBranch.phone);
  const context = [requestedDesk?.name, market].filter(Boolean).join(" · ");
  const messageLimit = 4000 - (context ? Array.from(context).length + 2 : 0);
  const prefill = inquiryMessage(searchParams, selectedBranchSlug);
  const brandQuestion = activeDoor === "general" && Boolean(prefill);
  const [usePrefill, setUsePrefill] = useState(!draft.message);
  const message = usePrefill ? prefill : draft.message;
  // Adjust during render so an island/topic change cannot paint or save
  // the previous question under the new key. Keep focus on the same control.
  if (currentKey !== key) {
    const next = readStoredDraft(key);
    setCurrentKey(key);
    setDraft(next);
    setUsePrefill(!next.message);
  }
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<
    (SubmitPublicInquiryResponse & { destination: string }) | null
  >(null);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  // Goes up to draw the check again when it never appeared (its script was blocked or hung).
  const [turnstileAttempt, setTurnstileAttempt] = useState(0);

  const formIdPrefix = useId();
  const turnstileSiteKey =
    typeof import.meta.env.VITE_TURNSTILE_SITE_KEY === "string"
      ? import.meta.env.VITE_TURNSTILE_SITE_KEY.trim()
      : "";
  const preview = getPlatformMode() === "preview";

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
          phone: branch.phone,
        })),
      );
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiBaseUrl, skipRemoteFetch, initialBranches]);

  useEffect(() => {
    if (!turnstileSiteKey || !turnstileRef.current) return;
    let cancelled = false;
    const container = turnstileRef.current;

    void renderTurnstileWidget(
      container,
      {
        sitekey: turnstileSiteKey,
        action: "inquiry",
        callback: (token: string) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      },
      () => !cancelled,
    )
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
  }, [turnstileSiteKey, turnstileAttempt]);

  /** A fresh check for the next send: the same widget reset, or drawn again if it never appeared. */
  function renewTurnstile() {
    setTurnstileToken("");
    if (turnstileWidgetIdRef.current) {
      resetTurnstileWidget(turnstileWidgetIdRef.current);
    } else if (turnstileSiteKey) {
      forgetTurnstileScript();
      setTurnstileAttempt((n) => n + 1);
    }
  }

  function updateSearchParam(nextDoor: InquiryKind, nextBranch: string) {
    const next = new URLSearchParams(searchParams);
    next.set("door", nextDoor);
    next.set("branch", nextBranch);
    if (nextBranch !== selectedBranchSlug) next.delete("market");
    setSearchParams(next, { replace: true });
  }

  function handleDoorSelect(door: InquiryKind) {
    setFormBannerError(null);
    setFieldErrors({});
    updateSearchParam(door, selectedBranchSlug);
  }

  function handleBranchSelect(branchSlug: string) {
    setFormBannerError(null);
    setFieldErrors({});
    updateSearchParam(activeDoor, branchSlug);
  }

  function updateField<K extends keyof FormDraft>(field: K, value: FormDraft[K]) {
    const updated = { ...draft, [field]: value };
    setDraft(updated);
    if (isDraftPristine(updated)) clearStoredDraft(key);
    else writeStoredDraft(key, updated, deskSlug);
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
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

    if (message.trim().length < 3) {
      errors.message = "Add a brief message so the right island team can help you.";
    } else if (Array.from(message.trim()).length > messageLimit) {
      errors.message = `Please shorten your message to ${messageLimit} characters or fewer.`;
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

  // Every field that can carry an error, in the order it appears on the page.
  const errorFieldOrder: Array<{ key: keyof FieldErrors; id: string; label: string }> = [
    { key: "sponsorship_scope", id: `${formIdPrefix}-scope-league`, label: "Sponsorship scope" },
    { key: "eventDate", id: `${formIdPrefix}-event-date`, label: "Event date" },
    { key: "estimatedHeadcount", id: `${formIdPrefix}-headcount`, label: "Estimated headcount" },
    { key: "estimatedCases", id: `${formIdPrefix}-cases`, label: "Estimated cases" },
    { key: "attested_21_plus", id: `${formIdPrefix}-attest`, label: "21+ confirmation" },
    { key: "contactName", id: `${formIdPrefix}-name`, label: "Your name" },
    { key: "contactEmail", id: `${formIdPrefix}-email`, label: "Email address" },
    { key: "message", id: `${formIdPrefix}-message`, label: "Your message" },
  ];
  const invalidFields = errorFieldOrder.filter((field) => Boolean(fieldErrors[field.key]));

  function focusField(id: string) {
    document.getElementById(id)?.focus();
  }

  // Focus moves to the first field that needs attention (after the errors render), so the
  // page only moves because focus did, never on its own.
  function focusFirstInvalid(errors: FieldErrors) {
    const first = errorFieldOrder.find((field) => Boolean(errors[field.key]));
    if (!first) return;
    window.requestAnimationFrame(() => focusField(first.id));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormBannerError(null);

    const localErrors = validateLocally();
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setFormBannerError(null);
      focusFirstInvalid(localErrors);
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

    // Include the published destination in the staff message. Internal team
    // routing remains determined by kind and branch.
    setSubmitting(true);
    const result = await submitPublicInquiry(
      {
        kind: activeDoor,
        branch_slug: selectedBranchSlug,
        contact_name: draft.contactName.trim(),
        contact_email: draft.contactEmail.trim(),
        contact_phone: draft.contactPhone.trim() || undefined,
        organization_name: draft.organizationName.trim() || undefined,
        message: context ? `${context}\n\n${message.trim()}` : message.trim(),
        attested_21_plus: activeDoor === "bulk_event" ? draft.attested21Plus : false,
        sponsorship_scope: activeDoor === "sponsorship" ? draft.sponsorshipScope : undefined,
        details_json: details,
        turnstile_token: turnstileToken || undefined,
      },
      apiBaseUrl,
    );
    setSubmitting(false);

    if (result.status === "error") {
      renewTurnstile();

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
      focusFirstInvalid(mappedErrors);
      return;
    }

    clearStoredDraft(key);
    setDraft(INITIAL_DRAFT);
    setTurnstileToken("");
    setFieldErrors({});
    setFormBannerError(null);
    setConfirmation({ ...result.data, destination });
  }

  function handleResetForNewInquiry() {
    clearStoredDraft(key);
    setConfirmation(null);
    setUsePrefill(false);
    setDraft(INITIAL_DRAFT);
    setFieldErrors({});
    setFormBannerError(null);
    renewTurnstile();
  }

  return (
    <>
      {/* Send us a message: the door selector sits directly above the form it controls, so
          picking a door never needs a scroll to reach the first field. */}
      <section
        className="contact-sec py-10 sm:py-14"
        id="inquiry-form"
        aria-labelledby="message-title"
        data-testid="contact-message-section"
      >
        <div className="ambros-wrap">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Primary Column */}
            <div className="lg:col-span-8">
              {/* Once the inquiry is sent, the confirmation takes over the section (and its
                  heading id), so the door picker and its heading step aside. */}
              {!confirmation ? (
                <div className="flex flex-col gap-2 pb-5" data-testid="message-header">
                  <p className="kicker m-0">Send us a message</p>
                  <h2 className="h3 m-0" id="message-title">
                    What do you need?
                  </h2>
                  <ChipRow
                    label="Inquiry doors"
                    activeKey={activeDoor}
                    testId="door-chips"
                    inset="var(--door-row-inset)"
                    className="door-chips"
                  >
                    {INQUIRY_DOORS.map((door) => {
                      const Icon = DOOR_ICONS[door.kind];
                      const isSelected = door.kind === activeDoor;
                      return (
                        <button
                          key={door.kind}
                          type="button"
                          disabled={submitting}
                          aria-pressed={isSelected}
                          data-testid={`door-chip-${door.kind}`}
                          onClick={(event) => {
                            // ChipRow only scrolls sideways. Respect the page's sticky-header padding too.
                            event.currentTarget.scrollIntoView?.({
                              block: "nearest",
                              inline: "nearest",
                            });
                            handleDoorSelect(door.kind);
                          }}
                          className={`ambros-press inline-flex shrink-0 min-h-11 items-center gap-2 whitespace-nowrap rounded-[6px] border px-3.5 py-2 text-[14px] font-semibold transition-colors ${
                            isSelected
                              ? "border-red-ink bg-red-ink text-white"
                              : "border-line bg-mat text-ink hover:border-ink"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0 lg:hidden" aria-hidden="true" />
                          <span>{door.shortLabel}</span>
                        </button>
                      );
                    })}
                  </ChipRow>
                </div>
              ) : null}
              {confirmation && (
                <div
                  data-testid="inquiry-confirmation"
                  className="rounded-[10px] border-2 border-ink bg-mat p-6 sm:p-8 space-y-6"
                >
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className="mt-0.5 h-7 w-7 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em] text-emerald-800">
                        Inquiry saved
                      </p>
                      <h2
                        id="message-title"
                        className="ambros-display m-0 text-[clamp(1.7rem,3.5vw,2.4rem)] font-bold uppercase leading-tight text-ink"
                      >
                        Reference {confirmation.public_reference}
                      </h2>
                    </div>
                  </div>

                  {preview && confirmation.preview_mode ? (
                    <div
                      data-testid="inquiry-preview-confirmation-notice"
                      className="border-l-4 border-red pl-4 text-[14.5px] leading-[1.55] text-ink"
                    >
                      <p className="m-0 font-semibold">{confirmation.confirmation_message}</p>
                    </div>
                  ) : (
                    <p className="m-0 text-[15.5px] leading-[1.6] text-ink">
                      Thank you. We received your inquiry.
                    </p>
                  )}

                  <dl className="m-0 grid grid-cols-1 gap-4 border-y border-line py-5 sm:grid-cols-3">
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                        Reference ID
                      </dt>
                      <dd className="m-0 mt-1 font-mono text-[14px] font-bold text-ink">
                        {confirmation.public_reference}
                      </dd>
                    </div>
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                        Requested desk or office
                      </dt>
                      <dd className="m-0 mt-1 text-[14.5px] font-semibold text-ink">
                        {confirmation.destination}
                      </dd>
                    </div>
                    <div>
                      <dt className="ambros-display text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-2">
                        Island company
                      </dt>
                      <dd className="m-0 mt-1 text-[14.5px] font-semibold text-ink">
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
                      Submit another inquiry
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
                className={confirmation ? "hidden" : "space-y-6"}
              >
                {/* Active Door Summary */}
                <div className="grid gap-3 border-b border-line pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className="ambros-display m-0 text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: "var(--red-ink)" }}
                    >
                      Requested desk or office: {destination}
                    </p>
                    <span className="text-[13px] font-semibold text-ink-2">
                      {[market, requestedDesk && selectedBranch.name].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <h3 className="ambros-display m-0 text-[clamp(1.5rem,2.6vw,1.9rem)] font-bold uppercase leading-tight text-ink">
                    {activeDoorMeta.title}
                  </h3>
                  <p className="m-0 text-[15px] leading-[1.55] text-ink-2">
                    {market && officePhone && (
                      <>
                        <a
                          href={officePhone}
                          className="text-link inline-flex min-h-11 items-center"
                        >
                          Call Guam {selectedBranch.phone}
                        </a>{" "}
                      </>
                    )}
                    {brandQuestion
                      ? requestedDesk
                        ? askForDesk(requestedDesk.name)
                        : "Call the main line and ask the operator to connect you."
                      : activeDoorMeta.summary}
                  </p>
                </div>

                {preview && !confirmation && (
                  <div
                    data-testid="contact-preview-banner"
                    className="flex items-start gap-2.5 border-l-2 border-red pl-3 text-[13.5px] text-ink"
                  >
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-red-ink" aria-hidden="true" />
                    <p className="m-0">
                      <strong>This is a test copy of the site. Don’t submit this form.</strong> It
                      saves your message here. Only a Shimizu Technology test inbox gets an email
                      alert.
                    </p>
                  </div>
                )}

                {/* Branch Selector */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${formIdPrefix}-branch`}
                    className="block text-[14px] font-semibold text-ink"
                  >
                    Island company <span className="text-red-ink">*</span>
                  </label>
                  <div className="relative">
                    <select
                      id={`${formIdPrefix}-branch`}
                      name="branch_slug"
                      disabled={submitting}
                      value={selectedBranchSlug}
                      onChange={(e) => handleBranchSelect(e.target.value)}
                      className="block h-12 w-full appearance-none rounded-[10px] border border-form-boundary bg-mat px-3.5 pr-10 text-[16px] text-ink focus:border-ink"
                    >
                      {branchOptions.map((branch) => (
                        <option key={branch.slug} value={branch.slug}>
                          {branch.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2"
                    />
                  </div>
                </div>

                {/* Door-Specific Fields: Sponsorship scope */}
                {activeDoor === "sponsorship" && (
                  <fieldset
                    data-testid="sponsorship-scope-fieldset"
                    className="hair-section m-0 min-w-0 space-y-3 border-x-0 border-b-0 p-0 pt-5"
                  >
                    <legend className="ambros-display px-1 text-[13px] font-bold uppercase tracking-[0.14em] text-ink">
                      Sponsorship scope <span className="text-red-ink">*</span>
                    </legend>
                    <p className="mt-0 mb-2.5 text-[13.5px] leading-[1.55] text-ink-2">
                      Ambros Inc. and our supplier partners focus community sponsorships on
                      island-wide leagues and major community events. Individual team requests are
                      still received and flagged for review.
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 transition-colors ${
                          draft.sponsorshipScope === "league_or_major_event"
                            ? "border-ink bg-mat"
                            : "border-line bg-mat"
                        }`}
                      >
                        <input
                          id={`${formIdPrefix}-scope-league`}
                          type="radio"
                          name="sponsorship_scope"
                          value="league_or_major_event"
                          checked={draft.sponsorshipScope === "league_or_major_event"}
                          onChange={() => updateField("sponsorshipScope", "league_or_major_event")}
                          className="mt-1 h-4 w-4 accent-red-ink"
                        />
                        <span className="space-y-0.5 text-[14px]">
                          <span className="block font-semibold text-ink">
                            League or Major Community Event
                          </span>
                          <span className="block text-[12.5px] text-ink-2">
                            Island-wide leagues, tournaments, charity drives, or public festivals.
                          </span>
                        </span>
                      </label>

                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 transition-colors ${
                          draft.sponsorshipScope === "individual_team"
                            ? "border-red bg-mat"
                            : "border-line bg-mat"
                        }`}
                      >
                        <input
                          type="radio"
                          name="sponsorship_scope"
                          value="individual_team"
                          checked={draft.sponsorshipScope === "individual_team"}
                          onChange={() => updateField("sponsorshipScope", "individual_team")}
                          className="mt-1 h-4 w-4 accent-red-ink"
                        />
                        <span className="space-y-0.5 text-[14px]">
                          <span className="block font-semibold text-ink">
                            Individual team request
                          </span>
                          <span className="block text-[12.5px] text-ink-2">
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
                          className="block text-[13.5px] font-semibold text-ink"
                        >
                          Event or league name (optional)
                        </label>
                        <input
                          id={`${formIdPrefix}-sponsorship-event-name`}
                          type="text"
                          value={draft.eventName}
                          onChange={(e) => updateField("eventName", e.target.value)}
                          placeholder="e.g., Summer softball league"
                          className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2 text-[16px] text-ink"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-sponsorship-event-date`}
                          className="block text-[13.5px] font-semibold text-ink"
                        >
                          Target event date (optional)
                        </label>
                        <input
                          id={`${formIdPrefix}-sponsorship-event-date`}
                          type="date"
                          value={draft.eventDate}
                          onChange={(e) => updateField("eventDate", e.target.value)}
                          className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2 text-[16px] text-ink"
                        />
                      </div>
                    </div>
                  </fieldset>
                )}

                {/* Door-Specific Fields: Bulk / Event Beverage Order */}
                {activeDoor === "bulk_event" && (
                  <div data-testid="bulk-event-details-panel" className="hair-section space-y-4">
                    <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-ink">
                      Event &amp; order details
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-event-date`}
                          className="block text-[13.5px] font-semibold text-ink"
                        >
                          Event date <span className="text-red-ink">*</span>
                        </label>
                        <input
                          id={`${formIdPrefix}-event-date`}
                          type="date"
                          required
                          value={draft.eventDate}
                          onChange={(e) => updateField("eventDate", e.target.value)}
                          aria-invalid={Boolean(fieldErrors.eventDate)}
                          aria-describedby={
                            fieldErrors.eventDate ? `${formIdPrefix}-event-date-error` : undefined
                          }
                          className="form-input block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                        />
                        {fieldErrors.eventDate && (
                          <p
                            id={`${formIdPrefix}-event-date-error`}
                            data-testid="bulk-event-date-error"
                            className="field-error"
                          >
                            {fieldErrors.eventDate}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-headcount`}
                          className="block text-[13.5px] font-semibold text-ink"
                        >
                          Estimated headcount <span className="text-red-ink">*</span>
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
                          aria-describedby={
                            fieldErrors.estimatedHeadcount
                              ? `${formIdPrefix}-headcount-error`
                              : undefined
                          }
                          className="form-input block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                        />
                        {fieldErrors.estimatedHeadcount && (
                          <p
                            id={`${formIdPrefix}-headcount-error`}
                            data-testid="bulk-event-headcount-error"
                            className="field-error"
                          >
                            {fieldErrors.estimatedHeadcount}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`${formIdPrefix}-cases`}
                          className="block text-[13.5px] font-semibold text-ink"
                        >
                          Estimated cases
                        </label>
                        <input
                          id={`${formIdPrefix}-cases`}
                          type="text"
                          inputMode="numeric"
                          value={draft.estimatedCases}
                          onChange={(e) => updateField("estimatedCases", e.target.value)}
                          placeholder="e.g., 25"
                          aria-invalid={Boolean(fieldErrors.estimatedCases)}
                          aria-describedby={
                            fieldErrors.estimatedCases ? `${formIdPrefix}-cases-error` : undefined
                          }
                          className="form-input block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3 py-2 text-[16px] text-ink"
                        />
                        {fieldErrors.estimatedCases && (
                          <p id={`${formIdPrefix}-cases-error`} className="field-error">
                            {fieldErrors.estimatedCases}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Required 21+ Attestation Checkbox */}
                    <div className="space-y-1.5">
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[14px] leading-snug text-ink">
                        <input
                          id={`${formIdPrefix}-attest`}
                          aria-describedby={
                            fieldErrors.attested_21_plus
                              ? `${formIdPrefix}-attest-error`
                              : undefined
                          }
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
                          className="mt-0.5 h-5 w-5 shrink-0 accent-red-ink"
                        />
                        <span>
                          <strong>21+ Age Attestation (Required):</strong> I confirm that I am 21
                          years of age or older and authorized to inquire about bulk or event
                          beverage orders.
                        </span>
                      </label>
                      {fieldErrors.attested_21_plus && (
                        <p
                          id={`${formIdPrefix}-attest-error`}
                          data-testid="bulk-event-21-plus-error"
                          className="field-error pl-8"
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
                      className="block text-[14px] font-semibold text-ink"
                    >
                      Business type (optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-business-type`}
                      type="text"
                      value={draft.businessType}
                      onChange={(e) => updateField("businessType", e.target.value)}
                      placeholder="e.g., Restaurant, store or hotel"
                      className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                    />
                  </div>
                )}

                {/* Door-Specific Fields: Brand Partner / Supplier */}
                {activeDoor === "brand_partner" && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`${formIdPrefix}-brand-portfolio`}
                        className="block text-[14px] font-semibold text-ink"
                      >
                        Brand or product portfolio (optional)
                      </label>
                      <input
                        id={`${formIdPrefix}-brand-portfolio`}
                        type="text"
                        value={draft.brandPortfolio}
                        onChange={(e) => updateField("brandPortfolio", e.target.value)}
                        placeholder="e.g., Beverages or household"
                        className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`${formIdPrefix}-territory-interest`}
                        className="block text-[14px] font-semibold text-ink"
                      >
                        Target islands (optional)
                      </label>
                      <input
                        id={`${formIdPrefix}-territory-interest`}
                        type="text"
                        value={draft.territoryInterest}
                        onChange={(e) => updateField("territoryInterest", e.target.value)}
                        placeholder="e.g., Guam and Saipan"
                        className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                      />
                    </div>
                  </div>
                )}

                {/* Contact Info Grid */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-name`}
                      className="block text-[14px] font-semibold text-ink"
                    >
                      Your name <span className="text-red-ink">*</span>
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
                      aria-describedby={
                        fieldErrors.contactName ? `${formIdPrefix}-name-error` : undefined
                      }
                      className="form-input block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                    />
                    {fieldErrors.contactName && (
                      <p id={`${formIdPrefix}-name-error`} className="field-error">
                        {fieldErrors.contactName}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-email`}
                      className="block text-[14px] font-semibold text-ink"
                    >
                      Email address <span className="text-red-ink">*</span>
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
                      aria-describedby={
                        fieldErrors.contactEmail ? `${formIdPrefix}-email-error` : undefined
                      }
                      className="form-input block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                    />
                    {fieldErrors.contactEmail && (
                      <p id={`${formIdPrefix}-email-error`} className="field-error">
                        {fieldErrors.contactEmail}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-phone`}
                      className="block text-[14px] font-semibold text-ink"
                    >
                      Phone number (optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-phone`}
                      name="contact_phone"
                      type="tel"
                      autoComplete="tel"
                      value={draft.contactPhone}
                      onChange={(e) => updateField("contactPhone", e.target.value)}
                      className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${formIdPrefix}-org`}
                      className="block text-[14px] font-semibold text-ink"
                    >
                      Business or organization (optional)
                    </label>
                    <input
                      id={`${formIdPrefix}-org`}
                      name="organization_name"
                      type="text"
                      autoComplete="organization"
                      value={draft.organizationName}
                      onChange={(e) => updateField("organizationName", e.target.value)}
                      className="block w-full min-h-11 rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] text-ink"
                    />
                  </div>
                </div>

                {/* Message */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${formIdPrefix}-message`}
                    className="block text-[14px] font-semibold text-ink"
                  >
                    How can we help? <span className="text-red-ink">*</span>
                  </label>
                  <textarea
                    id={`${formIdPrefix}-message`}
                    name="message"
                    rows={5}
                    required
                    value={message}
                    onChange={(e) => {
                      setUsePrefill(false);
                      updateField("message", e.target.value);
                    }}
                    placeholder={activeDoorMeta.messagePlaceholder}
                    aria-invalid={Boolean(fieldErrors.message)}
                    aria-describedby={
                      fieldErrors.message ? `${formIdPrefix}-message-error` : undefined
                    }
                    className="form-input block w-full rounded-[10px] border border-form-boundary bg-mat px-3.5 py-2.5 text-[16px] leading-[1.55] text-ink"
                  />
                  {earlier && (
                    <button
                      type="button"
                      disabled={submitting}
                      className="text-link min-h-11 max-w-full text-left [overflow-wrap:anywhere]"
                      onClick={() => {
                        setFieldErrors({});
                        setFormBannerError(null);
                        setSearchParams(earlier.params, { replace: true });
                      }}
                    >
                      Restore your earlier message about {earlier.label}?
                    </button>
                  )}
                  {fieldErrors.message && (
                    <p id={`${formIdPrefix}-message-error`} className="field-error">
                      {fieldErrors.message}
                    </p>
                  )}
                </div>

                {/* Turnstile Container */}
                <div data-testid="turnstile-container" className="hair-section">
                  {turnstileSiteKey ? (
                    <div ref={turnstileRef} className="turnstile-slot" />
                  ) : (
                    <p className="m-0 flex items-center gap-2 text-[13px] text-ink-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-ink" aria-hidden="true" />
                      <span>
                        Your details are encrypted and go only to the staff who handle messages for{" "}
                        {selectedBranch.name}.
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
                    <span>{submitting ? "Sending inquiry…" : "Send inquiry"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <Link
                    to="/privacy"
                    className="inline-flex min-h-11 items-center text-[13.5px] font-medium text-ink-2 underline underline-offset-2 hover:text-ink"
                  >
                    Privacy policy
                  </Link>
                </div>

                {/* Summary next to the submit button, with its space reserved from the start so
                    the button never moves (UI-07). It names the fields above that need a fix;
                    each name moves focus to its field. */}
                <FormErrorSummary
                  message={formBannerError}
                  fields={invalidFields}
                  testId="inquiry-form-error"
                />
              </form>
            </div>

            {/* Sidebar: island companies and careers, as hairline sections rather than boxes
                (shape rule: a card is only for a real item). */}
            <aside className="lg:col-span-4 space-y-10">
              <div className="hair-section grid gap-2.5" data-testid="contact-island-companies">
                <p
                  className="ambros-display m-0 inline-flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: "var(--red-ink)" }}
                >
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  <span>Island companies</span>
                </p>
                <p className="m-0 text-[14.5px] leading-[1.55] text-ink-2">
                  Call your island office for delivery times and warehouse hours.
                </p>
                <ul
                  className="rule-links"
                  aria-label="Island companies"
                  data-testid="contact-hub-links"
                >
                  {OCEANIA_HUB_LINKS.map((hub) => (
                    <li key={hub.slug}>
                      <Link to={`/oceania/${hub.slug}`}>
                        <span>{hub.label}</span>
                        <ArrowRight className="h-4 w-4 text-red-ink" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="hair-section grid justify-items-start gap-2.5">
                <p className="ambros-display m-0 text-[13px] font-bold uppercase tracking-[0.14em] text-ink">
                  Looking for careers?
                </p>
                <Link
                  to="/careers"
                  className="ambros-btn ambros-btn--line min-h-11 px-4 text-[13.5px]"
                >
                  <span>Apply on the Careers page.</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              <div>
                <Link to="/" className="ambros-btn ambros-btn--line h-[42px] px-4 text-[13.5px]">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Return to home</span>
                </Link>
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* "Who to contact for what" (spec §2 item 11a): compact, Guam open and the other islands
          behind a disclosure each. It sits after the form, so loading it never moves the form. */}
      <ContactDeskDirectory state={contactDesks} onRetry={contactDesks.retry} />
    </>
  );
}
