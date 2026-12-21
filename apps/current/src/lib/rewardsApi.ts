/**
 * Live client for the consumer Rewards API (p2.04, `api/app/controllers/api/v1/rewards`):
 *   POST   /api/v1/rewards/signup          birth_date, phone or email, attestations → 202 otp_sent
 *   POST   /api/v1/rewards/otp             phone or email → 202 otp_sent (sign-in code)
 *   POST   /api/v1/rewards/otp/verify      phone or email, code → 200 { session, consumer, age_verified }
 *   POST   /api/v1/rewards/token/refresh   refresh cookie → 200 { session } (rotates the cookie)
 *   GET    /api/v1/rewards/me              Bearer → 200 { consumer, age_verified, points_balance }
 *   DELETE /api/v1/rewards/session         refresh cookie → 204 (signs this device out)
 *   GET    /api/v1/rewards/redemptions     Bearer → 200 { redemptions, points_balance } (p2.06)
 *   POST   /api/v1/rewards/redemptions     Bearer, item + pickup (or raffle entries) → 201
 *   POST   /api/v1/rewards/redemptions/:code/cancel  Bearer → 200 (points back) or 409
 *   POST   /api/v1/rewards/wins/:id/pickup  Bearer, store + day + window → 201 (slice D1: a
 *          drawing winner books their free prize pickup)
 *   GET    /api/v1/rewards/history     Bearer, ?before= → 200 { history, history_next } (slice M5)
 *   PATCH  /api/v1/rewards/me          Bearer, email and marketing choices → 200 like GET (slice N2)
 *   DELETE /api/v1/rewards/me          Bearer → 200 { status: "closed" } (closes the account)
 * Errors are `{ error, code, message }`; under-21 is 422 `under_21` and creates nothing.
 *
 * Tokens (B-10): the access token lives in memory only. The refresh token is an httpOnly,
 * Secure, SameSite=Lax cookie on the API host that this code never sees: only sign-in, refresh,
 * sign-out and account closure send credentials (`credentials: "include"`), so the member stays
 * signed in across closed tabs for up to 30 days without a visit. localStorage keeps only a
 * "signed in on this device" flag (no token), so a visitor's page load doesn't ask the API.
 */
import { getApiBaseUrl } from "./config";
import { contactCurrentGuam } from "./memberSupport";

export interface ConsumerSummary {
  public_reference: string;
  status: string;
  phone_masked: string | null;
  age_verified: boolean;
  sms_marketing_opt_in: boolean;
  /** Slice N2: the email on file (null when none), whether it's verified, and marketing emails. */
  email?: string | null;
  email_verified?: boolean;
  email_marketing_opt_in?: boolean;
  /** The member's ledger balance from `/me`; null when the response didn't carry one (verify). */
  points_balance: number | null;
  /** When staff last unpaused this account (slice M5), or null. The app says so once. */
  reopened_at?: string | null;
  /** The newest prize drawing this member holds a win in (slice D1), or null. Said once. */
  won_at?: string | null;
  /** The newest "Notify me" this member was told about (slice N3), or null. Said once. */
  notify_notice?: { at: string; text: string } | null;
  /** On a saved change (PATCH /me): whether a "Confirm your email" link was just sent (slice N3). */
  email_confirmation_queued?: boolean;
}

/**
 * Something a member can ask to be told about (slice N3): a promotion before it starts, or a
 * sold-out shop item. The app keys each as "promotion:12" or "reward_item:34".
 */
export interface NotifyTarget {
  type: "promotion" | "reward_item";
  id: number;
}

export const notifyKey = (target: NotifyTarget) => `${target.type}:${target.id}`;

/** The target a key names, or null for a demo drop's local id. */
export function parseNotifyKey(key: string): NotifyTarget | null {
  const match = /^(promotion|reward_item):([1-9]\d{0,17})$/.exec(key);
  return match ? { type: match[1] as NotifyTarget["type"], id: Number(match[2]) } : null;
}

export interface OtpSent {
  status: "otp_sent";
  message: string;
  preview_mode: boolean;
  expires_in_seconds: number;
  /**
   * Phone codes in the sandbox only. Shown only in a local dev build with VITE_SHOW_SANDBOX_OTP
   * (never in a preview or production build): the member reads the code from the email or text.
   */
  sandbox_otp?: string;
}

/** Where a code goes: a mobile number (+1 and ten digits) or an email address. */
export type SignInContact = { phone: string } | { email: string };

/** The refresh token is never in the body: it's the cookie. */
interface SessionPair {
  access_token: string;
  access_token_expires_at: string;
  refresh_token_expires_at: string;
}

export interface SignupInput {
  birthDate: string;
  /** Joining by phone (with an optional `email` for receipts and emails) or by email alone. */
  contact: SignInContact;
  attested: boolean;
  smsOptIn: boolean;
  /** The version of the texts wording the form showed (required when smsOptIn). */
  smsConsentVersion?: string;
  /** A phone join's optional email. */
  email?: string;
  emailOptIn?: boolean;
  emailConsentVersion?: string;
  turnstileToken?: string;
}

/** A Preferences change (slice N2): any of these, in one PATCH /me. */
export interface PreferencesInput {
  /** A new address, or null to remove it. Saved unverified. */
  email?: string | null;
  emailOptIn?: boolean;
  emailConsentVersion?: string;
  smsOptIn?: boolean;
  smsConsentVersion?: string;
}

/** Codes the UI reacts to. `network` and `unavailable` are client-side. */
export type RewardsErrorCode =
  | "rewards_closed"
  | "under_21"
  | "invalid_birth_date"
  | "invalid_phone"
  | "sandbox_number_not_allowed"
  | "phone_country_not_supported"
  | "sms_opted_out"
  | "attestation_required"
  | "invalid_email"
  | "invalid_sign_in_email"
  | "sandbox_email_not_allowed"
  | "phone_required"
  | "email_is_sign_in"
  | "turnstile_failed"
  | "otp_rate_limited"
  | "rate_limited"
  | "otp_locked"
  | "otp_invalid"
  | "signup_conflict"
  | "account_suspended"
  | "otp_delivery_unavailable"
  | "invalid_refresh_token"
  | "refresh_in_progress"
  | "origin_not_allowed"
  | "invalid_consumer_token"
  | "missing_consumer_token"
  | "insufficient_points"
  | "out_of_stock"
  | "per_member_limit"
  | "daily_points_limit"
  | "size_required"
  | "item_unavailable"
  | "invalid_pickup_store"
  | "invalid_pickup_day"
  | "invalid_pickup_window"
  | "invalid_entries"
  | "not_pending"
  | "not_cancellable"
  | "not_found"
  | "session_changed"
  | "price_changed"
  | "item_changed"
  | "raffle_closed"
  | "request_key_reused"
  | "consent_text_outdated"
  | "email_required"
  | "claim_closed"
  | "prize_already_booked"
  | "visit_too_soon"
  | "visit_window_full"
  | "visit_started"
  | "winner_changed"
  | "confirmation_rate_limited"
  | "already_started"
  | "in_stock"
  | "too_many"
  | "network"
  | "service_unavailable"
  | "unavailable"
  | "unknown";

/**
 * A 503 on a phone code: texting is off (the sender isn't approved yet) or today's text budget is
 * spent. Email codes still work, so the member is pointed there.
 */
/**
 * `sms_opted_out` on the signed-in Marketing texts switch: the member is already signed in, so
 * email isn't the way round it; texting START is.
 */
export const SMS_OPTED_OUT_PREFERENCES_COPY =
  "This number replied STOP to our texts, so we can’t text it. Text START to our number first, then turn marketing texts on here.";

export const SMS_UNAVAILABLE_COPY =
  "We can’t text codes right now. Use your email instead, or try again in a little while.";

/**
 * Calm, specific copy for each refusal. The lines that send a member to Current Guam name the
 * member support contact (lib/memberSupport), read each time they're shown.
 */
export const ERROR_COPY: Record<RewardsErrorCode, string> = {
  rewards_closed: "Rewards isn't open yet.",
  under_21: "Rewards are for adults 21 and older.",
  invalid_birth_date: "That date doesn’t exist. Check the month and day.",
  invalid_phone: "Enter a 10-digit mobile number.",
  sandbox_number_not_allowed:
    "This preview only accepts the reserved demo numbers. Use one from your test list.",
  phone_country_not_supported:
    "We can only text codes to US and Guam mobile numbers. Use your email instead.",
  // The number replied STOP to our texts, which blocks every text: codes, and offers turned on in
  // the app, until it texts START.
  sms_opted_out:
    "This number replied STOP to our texts, so we can’t text it. Text START to our number first, or use your email instead.",
  attestation_required: "Check the box to confirm you’re 21+, live in Guam and aren’t excluded.",
  invalid_email: "Enter a valid email address or leave it blank.",
  invalid_sign_in_email: "Enter a valid email address.",
  sandbox_email_not_allowed:
    "This preview only sends codes to approved email addresses. Use one from your test list.",
  phone_required: "Texts need a mobile number. Join with your number to get them.",
  get email_is_sign_in() {
    return `You sign in with this email, so it can’t be changed or removed here. ${contactCurrentGuam()} to change it.`;
  },
  turnstile_failed: "We couldn’t confirm you’re human. Try again.",
  otp_rate_limited: "Too many codes requested. Wait a few minutes, then try again.",
  rate_limited: "Too many tries. Wait a few minutes, then try again.",
  service_unavailable: "Rewards is busy right now. Try again in a minute.",
  otp_locked: "Too many wrong codes. Wait 15 minutes, then ask for a new code.",
  otp_invalid: "That code doesn’t match or has expired. Check it, or send a new code.",
  signup_conflict: "We couldn’t finish signing you up. Try again.",
  // Staff paused this account (slice M2). The same words the API sends.
  get account_suspended() {
    return `This account is paused. ${contactCurrentGuam()}.`;
  },
  otp_delivery_unavailable: "We couldn’t send a code right now. Try again in a little while.",
  invalid_refresh_token: "Your Rewards session ended. Sign in again.",
  refresh_in_progress: "Your Rewards session is being renewed. Try again.",
  origin_not_allowed: "Your Rewards session ended. Sign in again.",
  invalid_consumer_token: "Your Rewards session ended. Sign in again.",
  missing_consumer_token: "Sign in to Current Guam Rewards to continue.",
  insufficient_points: "You don’t have enough points for that yet. Your points weren’t used.",
  out_of_stock: "That one just ran out. Your points weren’t used.",
  per_member_limit: "You’ve already got the most this item allows per member.",
  // The optional daily points limit (#122). The API's own message names the limit and what's
  // left today (API_WORDED_CODES); this is the fallback when it doesn't send one.
  daily_points_limit:
    "You’ve reached today’s points limit. Your points weren’t used. You can redeem again tomorrow.",
  size_required: "Pick a size first.",
  item_unavailable: "That item isn’t available right now. Your points weren’t used.",
  invalid_pickup_store: "That store isn’t taking pickups right now. Pick another store.",
  invalid_pickup_day: "That day isn’t open for pickups any more. Pick another day.",
  invalid_pickup_window: "Pick one of the pickup times.",
  invalid_entries: "Enter between 1 and 10 entries.",
  not_pending: "This pickup was already cancelled, expired or picked up.",
  not_cancellable: "Drawing entries can’t be cancelled.",
  not_found: "We couldn’t find that. Refresh and try again.",
  session_changed: "You signed in or out while that was sending. Nothing changed; try again.",
  price_changed:
    "The points price changed since you checked it. Look at the new price and confirm again.",
  item_changed: "This item changed since you opened it. Close it and open it again.",
  raffle_closed: "This draw has closed. No points were used.",
  request_key_reused: "Something went wrong. Close this and try again.",
  consent_text_outdated: "This page is out of date. Refresh it and try again.",
  email_required: "Add your email address to get Current Guam emails.",
  get claim_closed() {
    return `The time to claim this prize has ended. ${contactCurrentGuam()} if you think that’s wrong.`;
  },
  prize_already_booked: "Your prize pickup is already booked. Check “Your pickups”.",
  // Slice R4: dated store visits. visit_too_soon names the cutoff (API_WORDED_CODES).
  visit_too_soon: "That pickup time starts too soon. Pick a later one.",
  visit_window_full: "That pickup time just filled up. Pick another time.",
  visit_started:
    "Your pickup time has already started, so it can’t be changed or cancelled here. Ask the store.",
  get winner_changed() {
    return `This prize isn’t yours to book any more. ${contactCurrentGuam()} if you think that’s wrong.`;
  },
  confirmation_rate_limited:
    "We just sent a link. Check your email, or try again in a few minutes.",
  already_started: "This has already started.",
  in_stock: "This is in stock now.",
  too_many: "You’re waiting on a lot already. Take one off first.",
  network: "We couldn’t reach Rewards. Check your connection and try again.",
  unavailable: "Rewards sign-up isn’t available in this preview right now.",
  unknown: "Something went wrong. Try again.",
};

/**
 * Refusals whose API message carries details the fixed copy can't (the daily limit's "You can use
 * up to 500 points a day. You have 100 left today.", or the support contact). Only these show the
 * API's words; every other
 * code shows ERROR_COPY.
 */
const API_WORDED_CODES: ReadonlySet<RewardsErrorCode> = new Set([
  "daily_points_limit",
  // The API names the live support contact; the fixed copy only knows it once the footer loads.
  "account_suspended",
  "email_is_sign_in",
  // The API says how far ahead a pickup time must start (the rule staff set).
  "visit_too_soon",
]);
const MAX_API_MESSAGE = 300;

export class RewardsApiError extends Error {
  readonly code: RewardsErrorCode;
  readonly status: number;
  /** `apiMessage`: the API's own message, kept only for API_WORDED_CODES. */
  constructor(code: RewardsErrorCode, status: number, apiMessage?: unknown) {
    const worded =
      API_WORDED_CODES.has(code) &&
      typeof apiMessage === "string" &&
      apiMessage.trim() !== "" &&
      apiMessage.length <= MAX_API_MESSAGE
        ? apiMessage.trim()
        : null;
    super(worded ?? ERROR_COPY[code]);
    this.code = code;
    this.status = status;
  }
}

/** What to tell the member about a refusal: the API's words for API_WORDED_CODES, else ERROR_COPY. */
export function errorCopy(error: RewardsApiError): string {
  return API_WORDED_CODES.has(error.code) ? error.message : ERROR_COPY[error.code];
}

// Only member actions open a sheet. Reads, session restore and scans handle errors locally.
export const REWARDS_CLOSED_EVENT = "current:rewards-closed";

function reportClosedAction(method: string, error: unknown) {
  if (
    method !== "GET" &&
    error instanceof RewardsApiError &&
    error.status === 503 &&
    error.code === "rewards_closed"
  ) {
    window.dispatchEvent(new Event(REWARDS_CLOSED_EVENT));
  }
}

const KNOWN = new Set(Object.keys(ERROR_COPY));

/** The code for a refusal: the API's own code when we know it, else one from the status. */
export function errorCodeFor(status: number, code: unknown): RewardsErrorCode {
  if (typeof code === "string" && KNOWN.has(code)) return code as RewardsErrorCode;
  if (status === 429) return "rate_limited";
  if (status === 502 || status === 503 || status === 504) return "service_unavailable";
  return "unknown";
}

/** "1" while this device has a signed-in member. Not a token: the API cookie is the session. */
const MEMBER_HINT_KEY = "cg_rewards_member_v1";
/** Where older builds kept the refresh token; cleared on load so none lingers. */
const LEGACY_REFRESH_KEY = "cg_rewards_refresh_v1";
try {
  window.sessionStorage.removeItem(LEGACY_REFRESH_KEY);
} catch {
  // No storage (private mode, or no window): nothing to clear.
}

/**
 * The in-memory access token, and the signed-in flag (see the note at the top).
 *
 * `session` identifies the signed-in session. It changes when a new session starts (`set`, on
 * sign-in) and when one ends (`clear`), never when a refresh rotates the tokens (`rotate`). A
 * refresh or a claim that was in flight across a sign-out or a new sign-in can tell, and leave
 * the newer state alone, while claims in the same session keep working across rotations.
 */
export const tokenStore = {
  access: null as string | null,
  session: 0,
  /** A new session (sign-in). */
  set(access: string) {
    this.session += 1;
    this.access = access;
    this.writeHint(true);
  },
  /** The same session with a new access token (refresh; the API rotated the cookie). */
  rotate(access: string) {
    this.access = access;
  },
  /** Whether this device had a signed-in member when it last knew. */
  hinted(): boolean {
    try {
      return window.localStorage.getItem(MEMBER_HINT_KEY) === "1";
    } catch {
      return false;
    }
  },
  writeHint(on: boolean) {
    try {
      if (on) window.localStorage.setItem(MEMBER_HINT_KEY, "1");
      else window.localStorage.removeItem(MEMBER_HINT_KEY);
      window.sessionStorage.removeItem(LEGACY_REFRESH_KEY);
    } catch {
      // Storage can be blocked (private mode); the member then signs in again on the next visit.
    }
  },
  clear() {
    this.session += 1;
    this.access = null;
    this.writeHint(false);
  },
};

/**
 * One token refresh at a time for the whole tab. The API rotates the refresh cookie on every use,
 * so two overlapping refreshes (say, a claim's 401 retry and a session restore) would spend the
 * same token twice. Every caller shares the refresh already in flight. Another tab refreshing at
 * the same moment gets a 409 refresh_in_progress from the API; this tab then waits a moment and
 * tries once more with the cookie the other tab's refresh set.
 */
let refreshInFlight: { session: number; run: Promise<RefreshOutcome> } | null = null;

/**
 * What a refresh did: `renewed` stored a new token pair for the session it started in; `ended`
 * found that session over and cleared both tokens; `superseded` means a sign-out or a new
 * sign-in landed while it was in flight, so it changed nothing and its answer is void.
 */
export type RefreshOutcome = "renewed" | "ended" | "superseded";

/** How long to wait before retrying a refresh another tab was doing (409 refresh_in_progress). */
export const REFRESH_RETRY_MS = 400;

export interface RewardsApi {
  readonly available: boolean;
  signup(input: SignupInput): Promise<OtpSent>;
  requestCode(contact: SignInContact, turnstileToken?: string): Promise<OtpSent>;
  verify(contact: SignInContact, code: string): Promise<ConsumerSummary>;
  restore(): Promise<ConsumerSummary | null>;
  me(): Promise<ConsumerSummary>;
  /**
   * Swaps the refresh cookie for a new access token (see RefreshOutcome). Rejects with `network`
   * when the API can't be reached, leaving the session as it was.
   */
  refresh(): Promise<RefreshOutcome>;
  signOut(): Promise<void>;
  /** The member's pickups and raffle entries (p2.06). */
  redemptions(): Promise<ApiRedemptionList>;
  /** Slice R4: the days and visit windows the member can book at a store right now. */
  visitDays(storeId: string): Promise<ApiVisitDays>;
  /** Slice R4: moves a waiting visit to another day and window at the same store. */
  rescheduleRedemption(
    confirmationCode: string,
    input: { day: string; windowId: string },
  ): Promise<ApiRedemptionRescheduled>;
  /** Redeems an item: a pickup (store, day, window) or raffle entries. */
  redeem(input: RedeemInput): Promise<ApiRedemptionCreated>;
  /** Cancels a pending pickup; the points come back. */
  cancelRedemption(confirmationCode: string): Promise<ApiRedemptionCancelled>;
  /** The member's own points history, newest first; `before` is the last page's cursor. */
  history(before?: string | null): Promise<ApiHistoryPage>;
  /** Changes email and marketing choices (slice N2); answers with the member as now saved. */
  updatePreferences(input: PreferencesInput): Promise<ConsumerSummary>;
  /** Closes the account for good (DELETE /me); the tokens are dropped either way it ends. */
  closeAccount(): Promise<void>;
  /** A drawing winner books the free pickup for their prize (slice D1). */
  bookPrize(winId: number, input: PrizeBookingInput): Promise<ApiRedemptionCreated>;
  /** What the member is waiting on with Notify me (slice N3). */
  notifyInterests(): Promise<NotifyTarget[]>;
  /** Saves (on) or takes back (off) a Notify me. */
  setNotifyInterest(target: NotifyTarget, on: boolean): Promise<void>;
  /** "Send the link again" for an unconfirmed email (slice N3). */
  resendEmailConfirmation(): Promise<"sent" | "already_confirmed">;
}

/** One of the member's own drawing wins (`RewardShopPayload.member_win`). */
export interface ApiWin {
  id: number;
  item_title: string;
  /** choose_pickup: book now; booked: waiting at the store; collected; closed: claim time ran out. */
  status: "choose_pickup" | "booked" | "collected" | "closed";
  drawn_at: string;
  claim_by: string;
  pickup_code: string | null;
}

export interface PrizeBookingInput {
  storeId: string;
  /** YYYY-MM-DD in Guam. */
  day: string;
  windowId: string;
  requestKey?: string;
}

/** One row of the member's points history (`MemberRewardsHistory`), already in plain words. */
export interface ApiHistoryRow {
  id: number;
  kind:
    | "qr_claim"
    | "legacy_code_claim"
    | "redemption"
    | "redemption_refund"
    | "staff_adjustment"
    | "legacy_opening_balance"
    | "legacy_adjustment"
    | "legacy_reversal";
  points: number;
  title: string;
  /** The pickup's status in words ("Picked up Dec 9 at …"), or null. */
  detail: string | null;
  /** One sentence for a change the member didn't make themselves, shown once; null otherwise. */
  notice: string | null;
  /** Slice R4: the store visit booked with this pickup, on the row that spent the points. */
  visit?: ApiHistoryVisit | null;
  created_at: string;
}

export interface ApiHistoryVisit {
  store_name: string | null;
  address: string | null;
  /** YYYY-MM-DD in Guam. */
  date: string;
  window_label: string | null;
  status: "pending_pickup" | "missed" | "fulfilled" | "cancelled" | "expired" | "no_show";
}

/** Slice R4: `GET /api/v1/rewards/visit_days`, one store's bookable days and windows. */
export interface ApiVisitWindow {
  id: string;
  label: string;
  open: boolean;
  reason: "too_soon" | "ended" | "full" | null;
}

export interface ApiVisitDays {
  pickup_store_id: string;
  today: string;
  rules: { window_minutes: number; days_ahead: number; lead_minutes: number };
  days: { date: string; windows: ApiVisitWindow[] }[];
}

export interface ApiRedemptionRescheduled {
  redemption: ApiRedemption;
  changed: boolean;
}

export interface ApiHistoryPage {
  history: ApiHistoryRow[];
  /** Cursor for the next (older) page, or null at the end. */
  history_next: string | null;
  points_balance: number;
}

/** One row of the member's redemptions (`RewardShopPayload.consumer_redemption`). */
export interface ApiRedemption {
  confirmation_code: string;
  kind: "pickup" | "raffle_entry";
  status: "pending_pickup" | "fulfilled" | "cancelled" | "expired" | "entered" | "no_show";
  item: {
    id: string;
    title: string;
    short_name: string;
    kind: string;
    points_cost?: number;
    image_path?: string | null;
    /** The chosen photo's address (an item with a media photo instead of a typed path). */
    image_url?: string | null;
    image_alt?: string | null;
  };
  selected_size: string | null;
  entries: number;
  points_spent: number;
  pickup_store: {
    id: string;
    name: string;
    village: string;
    address: string | null;
  } | null;
  pickup_date: string | null;
  pickup_window: string | null;
  pickup_window_label: string | null;
  /** Slice R4: when the visit window starts (ISO); changing or cancelling ends then. */
  pickup_window_starts_at?: string | null;
  expires_at: string | null;
  cancellable: boolean;
  /** Slice R4: the member can still move the visit (before it starts). */
  reschedulable?: boolean;
  /** Slice R4: staff marked the visit missed; the points are held for a rebooking. */
  visit_missed?: boolean;
  /** A drawing winner's free prize pickup (slice D1). */
  prize?: boolean;
  created_at: string;
}

export interface ApiRedemptionList {
  redemptions: ApiRedemption[];
  points_balance: number;
  /** The member's own current drawing wins (slice D1). */
  wins?: ApiWin[];
}

export interface ApiRedemptionCreated {
  redemption: ApiRedemption;
  points_balance: number;
  /** null on a replay: the first request's receipt outcome isn't known (the address isn't kept). */
  receipt_queued: boolean | null;
  replayed?: boolean;
}

export interface ApiRedemptionCancelled {
  redemption: ApiRedemption;
  points_balance: number;
  refunded_points: number;
}

export interface RedeemInput {
  itemId: string;
  size?: string | null;
  storeId?: string;
  /** YYYY-MM-DD in Guam. */
  day?: string;
  windowId?: string;
  entries?: number;
  /** Optional receipt address. Sent once, never stored by the app. */
  receiptEmail?: string;
  /** What the member confirmed: a pickup or raffle entries, and the total points shown. */
  kind?: "pickup" | "raffle_entry";
  expectedPoints?: number;
  /** One key per confirmation intent: a retry after a lost response returns the original. */
  requestKey?: string;
}

/** How long the on-load session restore waits before falling back to signed out. */
export const RESTORE_DEADLINE_MS = 9000;

export function createRewardsApi(
  baseUrl: string = getApiBaseUrl(),
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  restoreDeadlineMs: number = RESTORE_DEADLINE_MS,
): RewardsApi {
  const available = /^https?:\/\//i.test(baseUrl);

  /**
   * `withCookie`: send the refresh cookie (sign-in, refresh, sign-out, closure only). `signal`
   * lets the on-load restore give up on a stalled request.
   */
  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    auth = false,
    withCookie = false,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!available) throw new RewardsApiError("unavailable", 0);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth && tokenStore.access) headers.Authorization = `Bearer ${tokenStore.access}`;
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/api/v1/rewards${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: withCookie ? "include" : "omit",
        signal,
      });
    } catch {
      throw new RewardsApiError("network", 0);
    }
    if (response.status === 204) return undefined as T;
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const { code, message } = (payload ?? {}) as { code?: unknown; message?: unknown };
      const error = new RewardsApiError(
        errorCodeFor(response.status, code),
        response.status,
        message,
      );
      // A single refresh can serve a restore, a scan and a submission. Let the caller decide.
      if (path !== "/token/refresh") reportClosedAction(method, error);
      throw error;
    }
    return payload as T;
  }

  /** A new session from sign-in. */
  const keep = (session: SessionPair) => {
    tokenStore.set(session.access_token);
  };

  const toSummary = (c: ConsumerSummary, balance?: unknown): ConsumerSummary => ({
    public_reference: c.public_reference,
    status: c.status,
    phone_masked: c.phone_masked,
    age_verified: c.age_verified,
    sms_marketing_opt_in: c.sms_marketing_opt_in,
    email: typeof c.email === "string" ? c.email : null,
    email_verified: c.email_verified === true,
    email_marketing_opt_in: c.email_marketing_opt_in === true,
    points_balance: typeof balance === "number" ? balance : null,
    reopened_at: typeof c.reopened_at === "string" ? c.reopened_at : null,
    won_at: typeof c.won_at === "string" ? c.won_at : null,
    notify_notice:
      c.notify_notice &&
      typeof c.notify_notice.at === "string" &&
      typeof c.notify_notice.text === "string"
        ? { at: c.notify_notice.at, text: c.notify_notice.text }
        : null,
  });

  /** The member and balance. Session-bound: an expired access token is refreshed and retried. */
  async function me(signal?: AbortSignal): Promise<ConsumerSummary> {
    const res = await authed<{ consumer: ConsumerSummary; points_balance?: unknown }>(
      "GET",
      "/me",
      undefined,
      false,
      signal,
    );
    return toSummary(res.consumer, res.points_balance);
  }

  function refresh(): Promise<RefreshOutcome> {
    // Share a refresh only with callers in the same session: one started before a sign-out or
    // a new sign-in answers for the old session, so a caller in the new one starts its own.
    if (refreshInFlight && refreshInFlight.session === tokenStore.session) {
      return refreshInFlight.run;
    }
    const flightSession = tokenStore.session;
    const run = (async (): Promise<RefreshOutcome> => {
      if (!available) return "ended";
      const session = tokenStore.session;
      // A sign-out or a new sign-in landed while this refresh was in flight: its answer is about
      // the old session, so it neither keeps nor clears anything.
      const superseded = () => tokenStore.session !== session;
      for (let attempt = 0; ; attempt += 1) {
        try {
          const res = await call<{ session: SessionPair }>(
            "POST",
            "/token/refresh",
            undefined,
            false,
            true,
          );
          if (superseded()) return "superseded";
          tokenStore.rotate(res.session.access_token);
          return "renewed";
        } catch (error) {
          if (superseded()) return "superseded";
          if (!(error instanceof RewardsApiError)) throw error;
          if (error.code === "refresh_in_progress" && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, REFRESH_RETRY_MS));
            if (superseded()) return "superseded";
            continue;
          }
          // No cookie, an ended session, another origin, or still racing: signed out here.
          if (error.status === 401 || error.status === 403 || error.status === 409) {
            tokenStore.clear();
            return "ended";
          }
          throw error;
        }
      }
    })();
    const flight = { session: flightSession, run };
    refreshInFlight = flight;
    const done = () => {
      if (refreshInFlight === flight) refreshInFlight = null;
    };
    run.then(done, done);
    return run;
  }

  /**
   * A member call: refreshes first when there's no access token, and once more on a 401, then
   * retries once. A session that has ended surfaces as `invalid_consumer_token` (401).
   */
  /**
   * Bound to the session it started in: if a sign-out or another sign-in lands while it is out,
   * it stops with `session_changed` (status 0) instead of retrying under the next member's token,
   * and never reports a 401 that would end the new session.
   */
  async function authed<T>(
    method: string,
    path: string,
    body?: unknown,
    withCookie = false,
    signal?: AbortSignal,
  ): Promise<T> {
    const session = tokenStore.session;
    const changed = () => new RewardsApiError("session_changed", 0);
    const renew = async () => {
      // Never aborted: see restore().
      const outcome = await refresh().catch((error: unknown) => {
        reportClosedAction(method, error);
        throw error;
      });
      // "ended": this session's own refresh was refused and cleared it (which also bumps the
      // session counter): that's an expired session, not someone else's sign-in.
      if (outcome === "ended") throw new RewardsApiError("invalid_consumer_token", 401);
      if (outcome === "superseded" || tokenStore.session !== session) throw changed();
    };
    if (!tokenStore.access) await renew();
    try {
      if (tokenStore.session !== session) throw changed();
      return await call<T>(method, path, body, true, withCookie, signal);
    } catch (error) {
      if (!(error instanceof RewardsApiError) || error.status !== 401) throw error;
      if (tokenStore.session !== session) throw changed();
      await renew();
      try {
        return await call<T>(method, path, body, true, withCookie, signal);
      } catch (retryError) {
        // A late 401 on the retry after a sign-out or new sign-in belongs to the old session.
        if (
          retryError instanceof RewardsApiError &&
          retryError.status === 401 &&
          tokenStore.session !== session
        ) {
          throw changed();
        }
        throw retryError;
      }
    }
  }

  return {
    available,
    redemptions: () => authed<ApiRedemptionList>("GET", "/redemptions"),
    visitDays: (storeId) =>
      authed<ApiVisitDays>("GET", `/visit_days?pickup_store_id=${encodeURIComponent(storeId)}`),
    rescheduleRedemption: (code, input) =>
      authed<ApiRedemptionRescheduled>(
        "POST",
        `/redemptions/${encodeURIComponent(code)}/reschedule`,
        { pickup_date: input.day, pickup_window: input.windowId },
      ),
    redeem: (input) =>
      authed<ApiRedemptionCreated>("POST", "/redemptions", {
        reward_item_id: input.itemId,
        ...(input.size ? { size: input.size } : {}),
        ...(input.storeId ? { pickup_store_id: input.storeId } : {}),
        ...(input.day ? { pickup_date: input.day } : {}),
        ...(input.windowId ? { pickup_window: input.windowId } : {}),
        ...(input.entries ? { entries: input.entries } : {}),
        ...(input.receiptEmail ? { receipt_email: input.receiptEmail } : {}),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(typeof input.expectedPoints === "number"
          ? { expected_points: input.expectedPoints }
          : {}),
        ...(input.requestKey ? { request_key: input.requestKey } : {}),
      }),
    cancelRedemption: (code) =>
      authed<ApiRedemptionCancelled>("POST", `/redemptions/${encodeURIComponent(code)}/cancel`),
    bookPrize: (winId, input) =>
      authed<ApiRedemptionCreated>("POST", `/wins/${encodeURIComponent(String(winId))}/pickup`, {
        pickup_store_id: input.storeId,
        pickup_date: input.day,
        pickup_window: input.windowId,
        ...(input.requestKey ? { request_key: input.requestKey } : {}),
      }),
    history: (before) =>
      authed<ApiHistoryPage>(
        "GET",
        before ? `/history?before=${encodeURIComponent(before)}` : "/history",
      ),
    async updatePreferences(input) {
      const res = await authed<{
        consumer: ConsumerSummary;
        points_balance?: unknown;
        email_confirmation_queued?: unknown;
      }>("PATCH", "/me", {
        ...(input.email !== undefined ? { email: input.email ?? "" } : {}),
        ...(input.emailOptIn !== undefined ? { email_marketing_opt_in: input.emailOptIn } : {}),
        ...(input.emailConsentVersion
          ? { email_consent_text_version: input.emailConsentVersion }
          : {}),
        ...(input.smsOptIn !== undefined ? { sms_marketing_opt_in: input.smsOptIn } : {}),
        ...(input.smsConsentVersion ? { sms_consent_text_version: input.smsConsentVersion } : {}),
      });
      return {
        ...toSummary(res.consumer, res.points_balance),
        email_confirmation_queued: res.email_confirmation_queued === true,
      };
    },
    async notifyInterests() {
      const res = await authed<{ interests?: unknown }>("GET", "/notify_interests");
      const rows = Array.isArray(res?.interests) ? res.interests : [];
      return rows.flatMap((row: { target_type?: unknown; target_id?: unknown }) => {
        const target = parseNotifyKey(`${String(row?.target_type)}:${String(row?.target_id)}`);
        return target ? [target] : [];
      });
    },
    async setNotifyInterest(target, on) {
      if (on) {
        await authed<unknown>("POST", "/notify_interests", {
          target_type: target.type,
          target_id: target.id,
        });
      } else {
        await authed<unknown>("DELETE", `/notify_interests/${target.type}/${target.id}`);
      }
    },
    async resendEmailConfirmation() {
      const res = await authed<{ status?: unknown }>("POST", "/me/email_confirmation");
      return res?.status === "already_confirmed" ? "already_confirmed" : "sent";
    },
    async closeAccount() {
      // With the cookie, so the API's answer clears it.
      await authed<unknown>("DELETE", "/me", undefined, true);
      tokenStore.clear();
    },
    signup(input) {
      // The birth date goes to the server once; nothing here stores or logs it.
      return call<OtpSent>("POST", "/signup", {
        birth_date: input.birthDate,
        ...input.contact,
        exclusion_attested: input.attested,
        guam_residency_attested: input.attested,
        sms_marketing_opt_in: input.smsOptIn,
        ...(input.smsConsentVersion ? { sms_consent_text_version: input.smsConsentVersion } : {}),
        ...(input.email && "phone" in input.contact ? { email: input.email } : {}),
        ...(input.emailOptIn ? { email_marketing_opt_in: true } : {}),
        ...(input.emailOptIn && input.emailConsentVersion
          ? { email_consent_text_version: input.emailConsentVersion }
          : {}),
        ...(input.turnstileToken ? { turnstile_token: input.turnstileToken } : {}),
      });
    },
    requestCode(contact, turnstileToken) {
      return call<OtpSent>("POST", "/otp", {
        ...contact,
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      });
    },
    async verify(contact, code) {
      const res = await call<{ session: SessionPair; consumer: ConsumerSummary }>(
        "POST",
        "/otp/verify",
        { ...contact, code },
        false,
        true,
      );
      keep(res.session);
      return toSummary(res.consumer);
    },
    async restore() {
      // Only a device that had a member asks the API (a visitor's load sends nothing).
      if (!tokenStore.hinted() || !available) return null;
      // A stalled restore gives up at the deadline, so the app falls back to signed out with Sign
      // in available instead of waiting forever. Only /me is aborted: the refresh is left to
      // finish, because aborting it after the API rotated the cookie would leave this browser
      // holding a superseded token, and the next visit would read as reuse and end the session.
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, restoreDeadlineMs);
      });
      const work = (async () => {
        try {
          if ((await refresh()) !== "renewed") return null;
          return await me(controller.signal);
        } catch (error) {
          if (error instanceof RewardsApiError && error.status === 401) tokenStore.clear();
          return null;
        }
      })();
      try {
        return await Promise.race([work, deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
    me,
    refresh,
    async signOut() {
      try {
        // The cookie revokes the session on the server (and is cleared); the access token is the
        // fallback when the cookie is gone.
        await call<void>("DELETE", "/session", undefined, Boolean(tokenStore.access), true);
      } catch {
        // Signing out locally still works if the server call fails.
      } finally {
        tokenStore.clear();
      }
    },
  };
}
