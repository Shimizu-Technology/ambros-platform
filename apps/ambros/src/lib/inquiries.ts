import type { PublicContactDesk } from "./contactDesks";
import { getPublicApiBaseUrl } from "./siteSettings";

export type InquiryKind =
  "new_account" | "bulk_event" | "sponsorship" | "brand_partner" | "general";

export type SponsorshipScope = "league_or_major_event" | "individual_team";

export interface InquiryDoorMeta {
  kind: InquiryKind;
  shortLabel: string;
  title: string;
  /** Topic heading on island pages. Only the published directory names desks. */
  teamLabel: string;
  summary: string;
  messagePlaceholder: string;
}

export const INQUIRY_DOORS: readonly InquiryDoorMeta[] = [
  {
    kind: "new_account",
    shortLabel: "Business account",
    title: "Open a business account",
    teamLabel: "Wholesale",
    summary:
      "Set up a wholesale trade account for your store, restaurant, hotel, bar, or island retail business.",
    messagePlaceholder:
      "Tell us about your business location, how often you need deliveries, and the product divisions you want to carry.",
  },
  {
    kind: "bulk_event",
    shortLabel: "Bulk / event order",
    title: "Bulk / event beverage order",
    teamLabel: "Events",
    summary:
      "Coordinate high-volume beverage orders and scheduled delivery for festivals, receptions, or corporate events (21+ required).",
    messagePlaceholder:
      "Share your venue, delivery access details, and the beverage mix you need quoted.",
  },
  {
    kind: "sponsorship",
    shortLabel: "Sponsorship",
    title: "Sponsorship / community event",
    teamLabel: "Events",
    summary:
      "Submit an island-wide league, cultural festival, or community sponsorship proposal for review.",
    messagePlaceholder:
      "Describe the event purpose, expected audience, dates, and the support you are requesting.",
  },
  {
    kind: "brand_partner",
    shortLabel: "Brand partner",
    title: "Brand partner / supplier",
    teamLabel: "Distribution",
    summary:
      "Connect with our distribution leadership regarding supplier portfolios, regional launches, and coverage across Guam, Saipan, Palau and American Samoa.",
    messagePlaceholder:
      "Outline your brand portfolio, target Pacific islands, and distribution goals.",
  },
  {
    kind: "general",
    shortLabel: "General inquiry",
    title: "General island inquiry",
    teamLabel: "Questions",
    summary:
      "Reach your local island desk for general questions, warehouse directions, or help finding the right person.",
    messagePlaceholder: "How can our local island desk help you today?",
  },
] as const;

// Internal notification queues can serve several offices. Only name a desk
// if this office actually publishes it, using its own spelling.
const deskTopics: Record<InquiryKind, RegExp> = {
  new_account: /\bnew accounts?\b/i,
  bulk_event: /\bevents?\b/i,
  sponsorship: /\bsponsorships?\b/i,
  brand_partner: /\b(brand partnerships?|suppliers?)\b/i,
  general: /\bgeneral\b/i,
};

export function inquiryDesk(
  desks: PublicContactDesk[],
  branch: string,
  kind: InquiryKind,
  requested: string | null,
) {
  const local = desks.filter((desk) => desk.branch?.slug === branch);
  const explicit =
    kind === "general" && requested ? local.find((desk) => desk.slug === requested) : undefined;
  return (
    explicit ??
    local.find((desk) => deskTopics[kind].test(desk.name)) ??
    local.find((desk) => deskTopics.general.test(desk.name))
  );
}

export const VALID_INQUIRY_KINDS = new Set<InquiryKind>(INQUIRY_DOORS.map((door) => door.kind));

export function normalizeInquiryDoor(raw: string | null | undefined): InquiryKind {
  const cleaned = (raw ?? "").trim().toLowerCase() as InquiryKind;
  return VALID_INQUIRY_KINDS.has(cleaned) ? cleaned : "new_account";
}

export function getInquiryDoorMeta(kind: InquiryKind): InquiryDoorMeta {
  return INQUIRY_DOORS.find((door) => door.kind === kind) ?? INQUIRY_DOORS[0]!;
}

export interface SubmitPublicInquiryPayload {
  kind: InquiryKind;
  branch_slug: string;
  contact_name: string;
  contact_email: string;
  contact_phone?: string;
  organization_name?: string;
  message: string;
  attested_21_plus?: boolean;
  sponsorship_scope?: SponsorshipScope;
  details_json?: Record<string, string | number>;
  turnstile_token?: string;
}

export interface SubmitPublicInquiryResponse {
  public_reference: string;
  kind: InquiryKind;
  assigned_team: string;
  assigned_team_label?: string;
  branch_slug: string;
  branch_name?: string;
  is_individual_team_request?: boolean;
  preview_mode: boolean;
  confirmation_message: string;
}

export type SubmitPublicInquiryResult =
  | { status: "ok"; data: SubmitPublicInquiryResponse }
  | {
      status: "error";
      httpStatus: number;
      code: string;
      message: string;
      details?: Record<string, string[]>;
    };

export async function submitPublicInquiry(
  payload: SubmitPublicInquiryPayload,
  baseUrl: string = getPublicApiBaseUrl(),
): Promise<SubmitPublicInquiryResult> {
  if (!baseUrl) {
    return {
      status: "error",
      httpStatus: 0,
      code: "api_unconfigured",
      message: "Inquiry submission is unavailable right now. Please try again shortly.",
    };
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/public/inquiries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      status: "error",
      httpStatus: 0,
      code: "network_error",
      message: "Could not reach the Ambros inquiry desk. Check your connection and try again.",
    };
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  if (!response.ok) {
    const code = typeof body.code === "string" ? body.code : `http_${response.status}`;
    const defaultMessage =
      response.status === 429
        ? "Too many submissions in a short window. Please wait a few minutes and try again."
        : "Please review the highlighted fields and try again.";

    return {
      status: "error",
      httpStatus: response.status,
      code,
      message: typeof body.message === "string" ? body.message : defaultMessage,
      details:
        body.details && typeof body.details === "object"
          ? (body.details as Record<string, string[]>)
          : undefined,
    };
  }

  return {
    status: "ok",
    data: body as unknown as SubmitPublicInquiryResponse,
  };
}
