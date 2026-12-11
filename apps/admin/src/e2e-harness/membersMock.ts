import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminMember,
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
  "lookupMember" | "getMember" | "listMemberLedger" | "listMemberRedemptions"
> {
  const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
  const miss = () =>
    new AdminApiError({
      status: 404,
      error: "not_found",
      code: "member_not_found",
      message: NOT_FOUND,
    });
  const known = (id: string) => {
    if (id !== TOKEN) throw miss();
  };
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
      if (!matches) throw miss();
      return { member: { id: TOKEN } };
    },
    getMember: async (id) => {
      await wait();
      known(id);
      const l = page(LEDGER, null);
      const r = page(REDEMPTIONS, null);
      return {
        member: MEMBER,
        ledger: l.rows,
        ledger_next: l.next,
        redemptions: r.rows,
        redemptions_next: r.next,
      };
    },
    listMemberLedger: async (id, before) => {
      await wait();
      known(id);
      const l = page(LEDGER, before);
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
