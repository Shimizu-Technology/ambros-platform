import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminMember,
  AdminMemberDetail,
  AdminMemberLedgerRow,
  AdminMemberRedemption,
  MemberLookupInput,
} from "../types/admin";
import { HARNESS_MEMBER_LINE } from "./pickupDeskMock";

// Members (slice M1) on synthetic data, for e2e/admin-members.spec.ts. It mirrors the API: one
// exact identifier (the whole phone number, the member code or a pickup code), the same "No member
// found" for any miss, a token instead of the account id, and pages of five.

/** The member behind the pickup desk mock's "CGR-•••••Q7Z" (see harnessMemberCode). */
export const HARNESS_MEMBER_CODE = "CGR-SYNTH00Q7Z";
const TOKEN = "harness-member-token-q7z";
const PAGE = 5;
const NOT_FOUND = "No member found. Check the number or code and try again.";

const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();

const MEMBER: AdminMember = {
  id: TOKEN,
  member_reference: "CGR-•••••Q7Z",
  phone_masked: `•••-•••-••${HARNESS_MEMBER_LINE.slice(-2)}`,
  status: "active",
  status_label: "Active",
  joined_at: "2026-11-02T01:00:00Z",
  points_balance: 340,
  points_earned: 540,
  points_spent: 300,
  points_returned: 100,
  points_adjusted: 0,
  waiting_pickups: 2,
  suspension: null,
  consent: {
    sms: { opted_in: true, sendable: true, status_label: "On", since: iso(240) },
    email: {
      opted_in: false,
      sendable: false,
      status_label: "Off: this contact unsubscribed",
      since: null,
    },
    email_on_file: true,
    email_verified: false,
    history: [
      {
        id: 3,
        channel: "email",
        action: "opt_out",
        source: "unsubscribe_link",
        source_label: "Unsubscribe link",
        consent_text_version: null,
        other_account: false,
        occurred_at: iso(48),
      },
      {
        id: 2,
        channel: "email",
        action: "opt_in",
        source: "signup",
        source_label: "When they joined",
        consent_text_version: "email-2026-12-11",
        other_account: false,
        occurred_at: iso(240),
      },
      {
        id: 1,
        channel: "sms",
        action: "opt_in",
        source: "signup",
        source_label: "When they joined",
        consent_text_version: "sms-signup-2026-12-11",
        other_account: false,
        occurred_at: iso(240),
      },
    ],
  },
};

/** Eight lines, newest first: two pages of five. */
const LEDGER: AdminMemberLedgerRow[] = [
  ledger(8, -100, "redemption", "Booked Synthetic Trucker Hat for pickup", { code: "CG-HAT892" }),
  ledger(7, 100, "redemption_refund", "Points returned: the member cancelled", {
    code: "CG-CUP777",
  }),
  ledger(6, -100, "redemption", "Booked Synthetic Cup for pickup", { code: "CG-CUP777" }),
  ledger(5, -100, "redemption", "Booked Synthetic Trucker Hat for pickup", { code: "CG-HAT234" }),
  ledger(4, 140, "qr_claim", "Scanned a Synthetic Lager card", { brand: "Synthetic Lager" }),
  ledger(3, 200, "qr_claim", "Scanned a Synthetic Lager card", { brand: "Synthetic Lager" }),
  ledger(2, 100, "qr_claim", "Scanned a Synthetic Cider card", { brand: "Synthetic Cider" }),
  ledger(1, 100, "qr_claim", "Scanned a Synthetic Cider card", { brand: "Synthetic Cider" }),
];

function ledger(
  id: number,
  points: number,
  kind: AdminMemberLedgerRow["kind"],
  description: string,
  extra: { code?: string; brand?: string },
): AdminMemberLedgerRow {
  return {
    id,
    kind,
    points,
    description,
    brand: extra.brand ?? null,
    batch_label: extra.brand ? `${extra.brand} launch cards` : null,
    pickup_code: extra.code ?? null,
    redemption_id: null,
    created_at: iso(10 - id),
  };
}

function redemption(
  id: number,
  code: string,
  item: string,
  store: { id: number; name: string },
  overrides: Partial<AdminMemberRedemption> = {},
): AdminMemberRedemption {
  return {
    id,
    confirmation_code: code,
    kind: "pickup",
    status: "pending_pickup",
    item_title: item,
    selected_size: null,
    entries: 1,
    points_spent: 100,
    pickup_store: store,
    pickup_date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    pickup_window_label: "4 – 6 PM",
    expires_at: iso(-200),
    created_at: iso(10 - id),
    collected_at: null,
    collected_by: null,
    no_show_at: null,
    no_show_by: null,
    cancelled_at: null,
    cancel_source: null,
    cancelled_by: null,
    expired_at: null,
    ...overrides,
  };
}

// The two hat pickups are the pickup desk mock's CG-HAT234 and CG-HAT892, so "Open in Pickups"
// finds them in the Rewards shop's list.
const REDEMPTIONS: AdminMemberRedemption[] = [
  redemption(8, "CG-HAT892", "Synthetic Trucker Hat", { id: 2, name: "Synthetic Store B" }),
  redemption(
    6,
    "CG-CUP777",
    "Synthetic Cup",
    { id: 1, name: "Synthetic Store A" },
    {
      status: "cancelled",
      cancelled_at: iso(3),
      cancel_source: "consumer",
    },
  ),
  redemption(5, "CG-HAT234", "Synthetic Trucker Hat", { id: 1, name: "Synthetic Store A" }),
];

function page<T extends { id: number }>(rows: T[], before: string | null) {
  const start = before ? rows.findIndex((row) => row.id < Number(before)) : 0;
  const slice = start < 0 ? [] : rows.slice(start, start + PAGE);
  const more = start >= 0 && start + PAGE < rows.length;
  return { rows: slice, next: more ? String(slice.at(-1)!.id) : null };
}

export function createMembersMock(): Pick<
  AdminApiClient,
  | "lookupMember"
  | "getMember"
  | "listMemberLedger"
  | "listMemberRedemptions"
  | "adjustMemberPoints"
  | "suspendMember"
  | "unsuspendMember"
  | "closeMember"
> {
  // Slice M2: changes stay in this page's memory, like the API's answers.
  let member: AdminMember = { ...MEMBER };
  const ledgerRows: AdminMemberLedgerRow[] = [...LEDGER];
  let closed = false;
  let nextId = 100;
  const keys = new Set<string>();
  const detail = (): AdminMemberDetail => {
    const l = page(ledgerRows, null);
    const r = page(REDEMPTIONS, null);
    return {
      member,
      ledger: l.rows,
      ledger_next: l.next,
      redemptions: r.rows,
      redemptions_next: r.next,
    };
  };
  const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
  const miss = () =>
    new AdminApiError({
      status: 404,
      error: "not_found",
      code: "member_not_found",
      message: NOT_FOUND,
    });
  const known = (id: string) => {
    if (id !== TOKEN || closed) throw miss();
  };
  const refuse = (status: number, code: string, message: string) =>
    new AdminApiError({ status, error: "validation_failed", code, message });
  return {
    lookupMember: async (input: MemberLookupInput) => {
      await wait();
      const matches =
        ("phone" in input &&
          input.phone.replace(/\D/g, "").endsWith(`671555${HARNESS_MEMBER_LINE}`)) ||
        ("member_code" in input &&
          input.member_code.replace(/^CGR-?/, "") === HARNESS_MEMBER_CODE.slice(4)) ||
        ("pickup_code" in input &&
          REDEMPTIONS.some(
            (r) =>
              r.confirmation_code.replace("CG-", "") === input.pickup_code.replace(/^CG-?/, ""),
          ));
      if (!matches || closed) throw miss();
      return { member: { id: TOKEN } };
    },
    getMember: async (id) => {
      await wait();
      known(id);
      return detail();
    },
    adjustMemberPoints: async (id, input) => {
      await wait();
      known(id);
      if (keys.has(input.request_key)) return detail();
      if (member.points_balance + input.points < 0) {
        throw refuse(422, "would_go_negative", "That would take their points below zero.");
      }
      keys.add(input.request_key);
      member = {
        ...member,
        points_balance: member.points_balance + input.points,
        points_adjusted: member.points_adjusted + input.points,
      };
      const words = input.reason.replace(/_/g, " ");
      ledgerRows.unshift({
        ...ledger(
          nextId++,
          input.points,
          "staff_adjustment",
          `Adjusted by Current Guam: ${words}`,
          {},
        ),
        created_at: new Date().toISOString(),
        adjustment: { reason: input.reason, note: input.note, by: "Synthetic Owner" },
      });
      return detail();
    },
    suspendMember: async (id, input) => {
      await wait();
      known(id);
      member = {
        ...member,
        status: "suspended",
        status_label: "Paused",
        suspension: {
          suspended_at: new Date().toISOString(),
          reason: input.reason,
          by: "Synthetic Owner",
        },
      };
      return detail();
    },
    unsuspendMember: async (id) => {
      await wait();
      known(id);
      member = { ...member, status: "active", status_label: "Active", suspension: null };
      return detail();
    },
    closeMember: async (id) => {
      await wait();
      known(id);
      closed = true;
      return { closed: true };
    },
    listMemberLedger: async (id, before) => {
      await wait();
      known(id);
      const l = page(ledgerRows, before);
      return { ledger: l.rows, ledger_next: l.next };
    },
    listMemberRedemptions: async (id, before) => {
      await wait();
      known(id);
      const r = page(REDEMPTIONS, before);
      return { redemptions: r.rows, redemptions_next: r.next };
    },
  };
}
