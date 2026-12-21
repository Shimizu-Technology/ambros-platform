import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminPickListLine,
  AdminPickListResponse,
  AdminRewardRedemption,
  AdminRewardRedemptionFilters,
  PickupDeskPickup,
  PickupDeskResponse,
  PickupDeskStore,
} from "../types/admin";

// The Rewards pickup desk on synthetic data, for e2e/admin-pickup-desk.spec.ts. It mirrors the
// API's answers: store scope (a plain 403 that never names the store), the 21+ check, idempotent hand-over and
// no-show (the same key replays), and 409 "Already collected at … by …" for a second device.
//
// Slice R5: the same pickups back the Rewards shop's Pickups list (filters, status counts, paging,
// the download), the warehouse pick list and its "Sent to store" mark, so marking a line sent
// shows on the desk's badge (e2e/admin-rewards-who-got-what.spec.ts).

/** Every desk action the screen sent, for the Playwright checks. */
export interface PickupDeskRequest {
  action: "fulfill" | "no_show";
  id: number;
  key: string;
  idChecked?: boolean;
  overrideWindow?: boolean;
}

// A reserved demo number (555-01xx), built at runtime so none is committed to this public repo.
export const HARNESS_MEMBER_LINE = ["01", "42"].join("");

const STORE_A: PickupDeskStore = {
  id: 1,
  name: "Synthetic Store A",
  village: "Tamuning",
  active: true,
};
const STORE_B: PickupDeskStore = {
  id: 2,
  name: "Synthetic Store B",
  village: "Dededo",
  active: true,
};

const GUAM_OFFSET_MS = 10 * 3_600_000;

/** A flat synthetic product picture (no brand media in this public repo). */
function picture(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${fill}"/><circle cx="100" cy="100" r="55" fill="#ffffff" opacity="0.6"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const ITEM_IDS: Record<string, { id: number; fill: string | null }> = {
  "Synthetic Trucker Hat": { id: 1, fill: "#b9483a" },
  "Synthetic Beach Tee With A Long Name": { id: 2, fill: "#3a6fb9" },
  "Synthetic Cap": { id: 3, fill: "#5f8a4a" },
  "Synthetic Mug": { id: 4, fill: null },
  "Synthetic Tote Bag": { id: 5, fill: "#c9a24a" },
};

/** The whole member code behind a masked one ("CGR-•••••Q7Z" -> "CGR-SYNTH00Q7Z"). */
export function harnessMemberCode(masked: string): string {
  return `CGR-SYNTH00${masked.slice(-3)}`;
}

function guamDay(offsetDays: number, now = new Date()) {
  const guam = new Date(now.getTime() + GUAM_OFFSET_MS + offsetDays * 86_400_000);
  return guam.toISOString().slice(0, 10);
}

/** The end of a pickup window: `hour` o'clock Guam time on a Guam date. */
function windowEnd(day: string, hour: number) {
  return new Date(
    Date.parse(`${day}T00:00:00Z`) + (hour * 3_600_000 - GUAM_OFFSET_MS),
  ).toISOString();
}

function pickup(
  id: number,
  code: string,
  item: string,
  size: string | null,
  store: PickupDeskStore,
  day: string,
  endHour: number,
  memberRef: string,
  overrides: Partial<PickupDeskPickup> = {},
): PickupDeskPickup {
  const ends = windowEnd(day, endHour);
  const fill = ITEM_IDS[item]?.fill ?? null;
  return {
    id,
    confirmation_code: code,
    status: "pending_pickup",
    member_reference: memberRef,
    item_title: item,
    item_image: { url: fill ? picture(fill) : null, path: null, alt: item },
    dispatched_at: null,
    selected_size: size,
    pickup_store: { id: store.id, name: store.name },
    pickup_date: day,
    pickup_window: WINDOWS.find((w) => w.endHour === endHour)?.id ?? "pm",
    pickup_window_label:
      endHour === 12 ? "10 AM – 12 PM" : endHour === 15 ? "1 – 3 PM" : "4 – 6 PM",
    pickup_window_ends_at: ends,
    window_over: Date.parse(ends) <= Date.now(),
    expires_at: new Date(Date.parse(ends) + 7 * 86_400_000).toISOString(),
    collected_at: null,
    collected_by: null,
    no_show_at: null,
    no_show_by: null,
    cancelled_at: null,
    expired_at: null,
    ...overrides,
  };
}

const PHONE_MEMBER = "CGR-•••••Q7Z";

/** Slice R4: the harness stores' visit times (no per-time limit). */
const WINDOWS = [
  { id: "am", label: "10 AM – 12 PM", endHour: 12 },
  { id: "mid", label: "1 – 3 PM", endHour: 15 },
  { id: "pm", label: "4 – 6 PM", endHour: 18 },
];

/** 12 synthetic stores with 10 lines each: more than fits on one printed page. */
function bigPickList(from: string, to: string, today: string): AdminPickListResponse {
  const stores = Array.from({ length: 12 }, (_, s) => {
    const lines: AdminPickListLine[] = Array.from({ length: 10 }, (_, l) => {
      const id = 10_000 + s * 100 + l;
      return {
        item: {
          id: l + 1,
          title: `Synthetic item ${l + 1} with a longer name`,
          image: { url: null, path: null, alt: `Synthetic item ${l + 1}` },
        },
        size: l % 3 === 0 ? "L" : null,
        count: 3,
        // Every fifth line went on the truck already (ticked on paper); every fourth went in part.
        sent_count: l % 5 === 4 ? 3 : l % 4 === 0 ? 1 : 0,
        waiting_count: l % 5 === 4 ? 0 : l % 4 === 0 ? 2 : 3,
        pickup_dates: [from],
        waiting_ids: l % 5 === 4 ? [] : [id, id + 50],
        sent_ids: l % 5 === 4 ? [id, id + 50, id + 70] : l % 4 === 0 ? [id + 70] : [],
        last_sent_at: l % 5 === 4 ? `${from}T00:00:00Z` : null,
      };
    });
    return {
      store: { id: 100 + s, name: `Synthetic Store ${s + 1}`, village: "Synthetic Village" },
      total: 30,
      sent: 3,
      lines,
    };
  });
  return {
    from,
    to,
    today,
    stores,
    store_choices: stores.map((s) => ({ id: s.store.id, name: s.store.name })),
    can_mark_sent: true,
    platform_mode: "preview",
  };
}

export function createPickupDeskMock(options: {
  staffName: string;
  storeIds: number[] | "all";
  requests: PickupDeskRequest[];
  /** `?picklist=big`: a long pick list (12 stores, 10 lines each) for the multi-page print check. */
  bigPickList?: boolean;
}): Pick<
  AdminApiClient,
  | "getPickupDesk"
  | "lookupPickups"
  | "fulfillPickup"
  | "markPickupNoShow"
  | "listRewardRedemptions"
  | "exportRewardRedemptions"
  | "cancelRewardRedemption"
  | "getPickList"
  | "markPickListSent"
  | "getPickupVisits"
  | "rebookPickup"
> {
  const today = guamDay(0);
  const tomorrow = guamDay(1);
  const yesterday = guamDay(-1);
  const pickups: PickupDeskPickup[] = [
    // The phone-number member's pickup, booked for tomorrow.
    pickup(101, "CG-HAT234", "Synthetic Trucker Hat", null, STORE_A, tomorrow, 18, PHONE_MEMBER),
    // Yesterday's window is over: a plain no-show.
    pickup(
      102,
      "CG-TEE345",
      "Synthetic Beach Tee With A Long Name",
      "XL",
      STORE_A,
      yesterday,
      15,
      "CGR-•••••M4K",
    ),
    // Collected earlier today on another device.
    pickup(103, "CG-CAP456", "Synthetic Cap", null, STORE_A, today, 12, "CGR-•••••P2D", {
      status: "fulfilled",
      collected_at: new Date(Date.now() - 20 * 60_000).toISOString(),
      collected_by: "Ana Example",
    }),
    // Booked for tomorrow: a no-show now needs the early warning.
    pickup(104, "CG-MUG567", "Synthetic Mug", null, STORE_A, tomorrow, 12, "CGR-•••••W8N"),
    // Another store's pickup.
    pickup(105, "CG-BAG678", "Synthetic Tote Bag", null, STORE_B, today, 18, "CGR-•••••H3J"),
    // Slice R5: tomorrow's pickups at the other store, for the warehouse pick list.
    pickup(106, "CG-HAT789", "Synthetic Trucker Hat", null, STORE_B, tomorrow, 12, "CGR-•••••K5R"),
    pickup(107, "CG-HAT892", "Synthetic Trucker Hat", null, STORE_B, tomorrow, 15, PHONE_MEMBER),
  ];
  // When each was booked: the newest first in the Pickups list.
  const bookedAt = new Map(
    pickups.map((p, index) => [p.id, new Date(Date.now() - (index + 1) * 3_600_000).toISOString()]),
  );
  const keys = new Map<number, { key: string; action: "fulfill" | "no_show" }>();
  const stores =
    options.storeIds === "all"
      ? [STORE_A, STORE_B]
      : [STORE_A, STORE_B].filter((s) => (options.storeIds as number[]).includes(s.id));
  const canWork = (storeId: number) => stores.some((s) => s.id === storeId);
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const fail = (status: number, code: string, message: string) =>
    new AdminApiError({ status, error: code, code, message });
  const clock = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: "Pacific/Guam",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(iso))
      : "earlier";

  function guard(id: number) {
    const found = pickups.find((p) => p.id === id);
    if (!found) throw fail(404, "redemption_not_found", "We couldn't find that pickup.");
    if (!canWork(found.pickup_store!.id))
      throw fail(403, "wrong_store", "This pickup is for another store.");
    return found;
  }

  function update(id: number, changes: Partial<PickupDeskPickup>) {
    const index = pickups.findIndex((p) => p.id === id);
    pickups[index] = { ...pickups[index]!, ...changes };
    return pickups[index]!;
  }

  const shopRow = (p: PickupDeskPickup): AdminRewardRedemption => ({
    id: p.id,
    confirmation_code: p.confirmation_code,
    kind: "pickup",
    status: p.status,
    member_reference: p.member_reference,
    item: {
      id: ITEM_IDS[p.item_title]?.id ?? 0,
      slug: `synthetic-item-${ITEM_IDS[p.item_title]?.id ?? 0}`,
      title: p.item_title,
      image: p.item_image,
    },
    selected_size: p.selected_size,
    entries: 1,
    points_spent: 100,
    pickup_store: p.pickup_store,
    pickup_date: p.pickup_date,
    pickup_window_label: p.pickup_window_label,
    expires_at: p.expires_at,
    cancelled_at: p.cancelled_at,
    cancel_source: p.cancelled_at ? "staff" : null,
    expired_at: p.expired_at,
    collected_at: p.collected_at,
    no_show_at: p.no_show_at,
    dispatched_at: p.dispatched_at ?? null,
    created_at: bookedAt.get(p.id)!,
  });
  const PAGE = 4;
  function filtered(filters: AdminRewardRedemptionFilters, withStatus = true) {
    const fromMs = filters.from ? Date.parse(`${filters.from}T00:00:00Z`) - GUAM_OFFSET_MS : null;
    const toMs = filters.to
      ? Date.parse(`${filters.to}T00:00:00Z`) - GUAM_OFFSET_MS + 86_400_000
      : null;
    return pickups
      .map(shopRow)
      .filter(
        (r) =>
          (!withStatus || !filters.status || r.status === filters.status) &&
          (!filters.item_id || r.item.id === filters.item_id) &&
          (!filters.store_id || r.pickup_store?.id === filters.store_id) &&
          (!filters.q || r.confirmation_code === filters.q) &&
          (!filters.member || harnessMemberCode(r.member_reference) === filters.member) &&
          (fromMs === null || Date.parse(r.created_at) >= fromMs) &&
          (toMs === null || Date.parse(r.created_at) < toMs),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  function lines(rows: PickupDeskPickup[]): AdminPickListLine[] {
    const groups = new Map<string, PickupDeskPickup[]>();
    for (const p of rows) {
      const key = `${p.item_title}|${p.selected_size ?? ""}`;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    return [...groups.values()]
      .map((group) => {
        const first = group[0]!;
        const sent = group.filter((p) => p.dispatched_at);
        return {
          item: {
            id: ITEM_IDS[first.item_title]?.id ?? 0,
            title: first.item_title,
            image: first.item_image!,
          },
          size: first.selected_size,
          count: group.length,
          sent_count: sent.length,
          waiting_count: group.length - sent.length,
          pickup_dates: [...new Set(group.map((p) => p.pickup_date!))].sort(),
          waiting_ids: group.filter((p) => !p.dispatched_at).map((p) => p.id),
          sent_ids: sent.map((p) => p.id),
          last_sent_at:
            sent
              .map((p) => p.dispatched_at!)
              .sort()
              .at(-1) ?? null,
        };
      })
      .sort((a, b) => a.item.title.localeCompare(b.item.title));
  }
  const shop = {
    listRewardRedemptions: async (filters: AdminRewardRedemptionFilters = {}) => {
      await wait(80);
      const all = filtered(filters);
      const start = filters.cursor ? Number(filters.cursor) : 0;
      const counts: Record<string, number> = {};
      for (const r of filtered(filters, false)) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return {
        reward_redemptions: all.slice(start, start + PAGE),
        next_cursor: start + PAGE < all.length ? String(start + PAGE) : null,
        can_manage: true,
        platform_mode: "preview",
        // Like the API: counts and filter choices on the first page only.
        ...(filters.cursor
          ? {}
          : {
              status_counts: counts,
              filter_items: Object.entries(ITEM_IDS).map(([title, { id }]) => ({
                id,
                title,
                kind: "merch" as const,
              })),
              filter_stores: [STORE_A, STORE_B].map((s) => ({ id: s.id, name: s.name })),
            }),
      };
    },
    exportRewardRedemptions: async () => ({
      blob: new Blob(["Pickup code\r\n"], { type: "text/csv" }),
      filename: "rewards-pickups.csv",
      contentType: "text/csv",
    }),
    cancelRewardRedemption: async (id: number) => {
      await wait();
      const found = pickups.find((p) => p.id === id);
      if (!found || found.status !== "pending_pickup")
        throw fail(409, "not_pending", "This pickup was already closed.");
      return {
        reward_redemption: shopRow(
          update(id, { status: "cancelled", cancelled_at: new Date().toISOString() }),
        ),
      };
    },
    getPickList: async ({
      from,
      to,
      storeId,
    }: {
      from: string;
      to?: string;
      storeId?: number | null;
    }) => {
      await wait(80);
      const until = to || from;
      const waiting = pickups.filter(
        (p) =>
          p.status === "pending_pickup" &&
          p.pickup_date! >= from &&
          p.pickup_date! <= until &&
          canWork(p.pickup_store!.id) &&
          (!storeId || p.pickup_store!.id === storeId),
      );
      if (options.bigPickList) return bigPickList(from, until, today);
      const response: AdminPickListResponse = {
        from,
        to: until,
        today,
        stores: stores
          .map((store) => {
            const here = lines(waiting.filter((p) => p.pickup_store!.id === store.id));
            return {
              store: { id: store.id, name: store.name, village: store.village },
              total: here.reduce((sum, l) => sum + l.count, 0),
              sent: here.reduce((sum, l) => sum + l.sent_count, 0),
              lines: here,
            };
          })
          .filter((entry) => entry.lines.length > 0),
        store_choices: stores.map((s) => ({ id: s.id, name: s.name })),
        can_mark_sent: options.storeIds === "all",
        platform_mode: "preview",
      };
      return response;
    },
    markPickListSent: async (storeId: number, ids: number[], sent: boolean) => {
      await wait();
      if (options.storeIds !== "all")
        throw fail(
          403,
          "insufficient_permission",
          "Only the Rewards team can mark pickups as sent.",
        );
      let changed = 0;
      for (const id of ids) {
        const found = pickups.find((p) => p.id === id);
        if (!found || found.pickup_store?.id !== storeId || found.status !== "pending_pickup")
          continue;
        if (sent === Boolean(found.dispatched_at)) continue;
        update(id, { dispatched_at: sent ? new Date().toISOString() : null });
        changed += 1;
      }
      return { changed, sent };
    },
  };

  // Slice R4: one store's visits on one day, and moving a visit to another day and time.
  const live = (p: PickupDeskPickup) => p.status === "pending_pickup" || p.status === "fulfilled";
  const visitsApi: Pick<AdminApiClient, "getPickupVisits" | "rebookPickup"> = {
    getPickupVisits: async (storeId, date) => {
      await wait();
      if (!canWork(storeId)) throw fail(403, "wrong_store", "This pickup is for another store.");
      const day = date ?? today;
      const here = pickups.filter((p) => p.pickup_store?.id === storeId && live(p));
      const waitingOn = (d: string) =>
        here.filter((p) => p.pickup_date === d && p.status === "pending_pickup").length;
      const days = Array.from({ length: 22 }, (_, i) => guamDay(i)).map((d) => ({
        date: d,
        waiting: waitingOn(d),
      }));
      // Visits by day also keeps the last week's days that still have visits, marked past.
      const pastDays = Array.from({ length: 7 }, (_, i) => guamDay(i - 7))
        .filter((d) => here.some((p) => p.pickup_date === d))
        .map((d) => ({ date: d, waiting: waitingOn(d), bookable: false, past: true }));
      const scheduleDays = [
        ...pastDays,
        ...days.map((d) => ({ ...d, bookable: true, past: false })),
      ].map((d) => ({
        ...d,
        visits: here.filter((p) => p.pickup_date === d.date).length,
        closed: false,
      }));
      return {
        store_id: storeId,
        date: day,
        today,
        closed: false,
        pickup_day: true,
        capacity: null,
        rules: {
          window_minutes: 120,
          days_ahead: 21,
          same_day: false,
          lead_minutes: 0,
          missed_policy: "refund",
        },
        windows: WINDOWS.map((w) => {
          const over = Date.parse(windowEnd(day, w.endHour)) <= Date.now();
          return {
            id: w.id,
            label: w.label,
            open: !over,
            reason: over ? ("ended" as const) : null,
            booked: here.filter((p) => p.pickup_date === day && p.pickup_window === w.id).length,
            capacity: null,
          };
        }),
        days,
        schedule_days: scheduleDays,
        visits: here.filter((p) => p.pickup_date === day),
      };
    },
    rebookPickup: async (id, input) => {
      await wait();
      const found = guard(id);
      if (found.status !== "pending_pickup")
        throw fail(409, "not_pending", "This pickup was already closed.");
      const w = WINDOWS.find((x) => x.id === input.pickupWindow);
      if (!w) throw fail(422, "invalid_pickup_window", "Pick a time from the list.");
      const ends = windowEnd(input.pickupDate, w.endHour);
      return {
        pickup: update(id, {
          pickup_date: input.pickupDate,
          pickup_window: w.id,
          pickup_window_label: w.label,
          pickup_window_ends_at: ends,
          window_over: false,
          expires_at: new Date(Date.parse(ends) + 7 * 86_400_000).toISOString(),
          visit_missed_at: null,
        }),
        changed: true,
      };
    },
  };

  return {
    ...shop,
    ...visitsApi,
    getPickupDesk: async (storeId) => {
      await wait(60);
      const chosen =
        stores.length === 1 && !storeId
          ? stores[0]!
          : (stores.find((s) => s.id === storeId) ?? null);
      const response: PickupDeskResponse = {
        stores,
        store_fixed: stores.length === 1,
        store_id: chosen?.id ?? null,
        today,
      };
      if (chosen) {
        const here = pickups.filter((p) => p.pickup_store?.id === chosen.id);
        response.pending = here.filter((p) => p.status === "pending_pickup");
        response.done_today = here.filter(
          (p) => p.status === "fulfilled" || p.status === "no_show",
        );
      }
      return response;
    },
    lookupPickups: async (lookup) => {
      await wait();
      if (!lookup.storeId && stores.length > 1)
        throw fail(422, "invalid_pickup_store", "Pick your store first.");
      const storeId = lookup.storeId ?? stores[0]!.id;
      if (lookup.phone !== undefined) {
        const digits = lookup.phone.replace(/\D/g, "");
        if (digits.length < 10)
          throw fail(
            422,
            "invalid_phone",
            "Type the member's whole phone number, with the area code.",
          );
        const match = digits.endsWith(`671555${HARNESS_MEMBER_LINE}`);
        return {
          pickups: match
            ? pickups.filter(
                (p) =>
                  p.member_reference === PHONE_MEMBER &&
                  p.pickup_store?.id === storeId &&
                  p.status === "pending_pickup",
              )
            : [],
        };
      }
      const code = `CG-${(lookup.code ?? "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .replace(/^CG/, "")}`;
      const found = pickups.find((p) => p.confirmation_code === code);
      if (!found)
        throw fail(
          404,
          "redemption_not_found",
          "We couldn't find a pickup with that code. Check it and try again.",
        );
      guard(found.id);
      return { pickups: [found] };
    },
    fulfillPickup: async (id, input) => {
      options.requests.push({
        action: "fulfill",
        id,
        key: input.idempotencyKey,
        idChecked: input.idChecked,
      });
      await wait();
      const found = guard(id);
      const prior = keys.get(id);
      if (prior?.key === input.idempotencyKey && prior.action === "fulfill")
        return { pickup: found, replayed: true };
      if (!input.idChecked)
        throw fail(
          422,
          "id_check_required",
          "Tick the box to confirm you checked a photo ID and they are 21 or older.",
        );
      if (found.status === "fulfilled")
        throw fail(
          409,
          "already_collected",
          `Already collected at ${clock(found.collected_at)} by ${found.collected_by}.`,
        );
      if (found.status !== "pending_pickup")
        throw fail(
          422,
          "not_collectable",
          "This pickup can't be handed over. The points went back to the member.",
        );
      keys.set(id, { key: input.idempotencyKey, action: "fulfill" });
      return {
        pickup: update(id, {
          status: "fulfilled",
          collected_at: new Date().toISOString(),
          collected_by: options.staffName,
        }),
        replayed: false,
      };
    },
    markPickupNoShow: async (id, input) => {
      options.requests.push({
        action: "no_show",
        id,
        key: input.idempotencyKey,
        overrideWindow: input.overrideWindow,
      });
      await wait();
      const found = guard(id);
      const prior = keys.get(id);
      if (prior?.key === input.idempotencyKey && prior.action === "no_show")
        return { pickup: found, replayed: true };
      if (found.status === "fulfilled")
        throw fail(
          409,
          "already_collected",
          `Already collected at ${clock(found.collected_at)} by ${found.collected_by}.`,
        );
      if (found.status !== "pending_pickup")
        throw fail(409, "not_pending", "This pickup was already closed.");
      if (!found.window_over && !input.overrideWindow)
        throw fail(422, "window_not_over", "Their pickup time hasn't ended yet.");
      keys.set(id, { key: input.idempotencyKey, action: "no_show" });
      return {
        pickup: update(id, {
          status: "no_show",
          no_show_at: new Date().toISOString(),
          no_show_by: options.staffName,
        }),
        replayed: false,
      };
    },
  };
}
