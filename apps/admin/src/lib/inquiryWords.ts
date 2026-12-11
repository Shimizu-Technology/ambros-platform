import { mailtoHref } from "@ambros/contact-links";
import type {
  AdminInquiry,
  InquiryClosingOutcome,
  InquiryKind,
  InquiryStatus,
  InquiryStatusFilter,
} from "../types/admin";

// The words the Inquiries screen uses, in one place so the list, the detail panel and the tests
// agree (slice I1). Staff never see the stored values ("closed", "bulk_event").

export const STATUS_WORDS: Record<InquiryStatus, string> = {
  new: "New",
  assigned: "Assigned",
  closed: "Closed",
  spam: "Spam",
};

/** The "Where it stands" choices in the detail panel. */
export const STATUS_CHOICES: Array<{ value: InquiryStatus; label: string }> = [
  { value: "new", label: "New (nobody has it yet)" },
  { value: "assigned", label: "Assigned (someone is on it)" },
  { value: "closed", label: "Closed" },
  { value: "spam", label: "Not a real inquiry (spam)" },
];

export const STATUS_FILTER_WORDS: Record<InquiryStatusFilter, string> = {
  open: "Open (new and assigned)",
  new: "New",
  assigned: "Assigned",
  closed: "Closed",
  spam: "Spam",
  all: "Everything except spam",
};

export const OUTCOME_WORDS: Record<InquiryClosingOutcome, string> = {
  done: "Done",
  approved: "Approved",
  declined: "Declined",
  referred: "Referred to someone else",
};

/** Approved and Declined are only for sponsorship requests (the API refuses them otherwise). */
export function outcomesFor(kind: InquiryKind): InquiryClosingOutcome[] {
  return kind === "sponsorship"
    ? ["done", "approved", "declined", "referred"]
    : ["done", "referred"];
}

export const KIND_WORDS: Record<InquiryKind, string> = {
  new_account: "Open a business account",
  bulk_event: "Bulk or event order",
  sponsorship: "Sponsorship",
  brand_partner: "Brand partner or supplier",
  general: "General question",
};

export function isOpen(status: InquiryStatus): boolean {
  return status === "new" || status === "assigned";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since the inquiry came in (0 on the day it arrived). */
export function ageInDays(createdAt: string, now: number = Date.now()): number {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return 0;
  return Math.max(0, Math.floor((now - created) / DAY_MS));
}

/** "Less than a day old", "1 day old", "12 days old": whole 24-hour days, so midnight changes nothing. */
export function ageWords(days: number): string {
  if (days <= 0) return "Less than a day old";
  return days === 1 ? "1 day old" : `${days} days old`;
}

/** Open inquiries turn amber after 2 days and red after a week. */
export function ageTone(days: number): "neutral" | "warning" | "danger" {
  if (days >= 7) return "danger";
  if (days >= 2) return "warning";
  return "neutral";
}

/** A reply link with the reference in the subject, so the customer's answer can be matched. */
export function replyHref(inquiry: Pick<AdminInquiry, "contact_email" | "public_reference">) {
  const href = mailtoHref(inquiry.contact_email);
  if (!href) return null;
  const subject = `Re: your Ambros inquiry (${inquiry.public_reference})`;
  return `${href}?subject=${encodeURIComponent(subject)}`;
}

const DETAIL_WORDS: Record<string, string> = {
  event_date: "Event date",
  estimated_headcount: "Expected guests",
  estimated_cases: "Expected cases",
  event_name: "Event or league name",
  sponsorship_scope: "Sponsorship for",
  business_type: "Type of business",
  brand_portfolio: "Brands they carry",
  territory_interest: "Islands they're interested in",
};

export function detailLabel(key: string): string {
  return DETAIL_WORDS[key] ?? key.replace(/_/g, " ");
}

export function detailValue(key: string, value: string | number | boolean | null): string {
  if (key === "sponsorship_scope") {
    if (value === "individual_team") return "One sports team";
    if (value === "league_or_major_event") return "A league or big community event";
  }
  return String(value ?? "");
}

/** The details worth showing (blank answers left out). */
export function detailEntries(details: AdminInquiry["details_json"]) {
  return Object.entries(details || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim().length > 0,
  );
}

export function formatWhen(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(parsed));
}

/**
 * Tells the admin shell the address changed in place (replaceState doesn't fire popstate), so
 * "Keep editing" after a Back restores the Inquiries filters and search, not the ones it first saw.
 */
export const URL_REPLACED_EVENT = "ambros-admin:url-replaced";
