import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { PickupDeskPickup, PickupDeskResponse, PickupDeskStore } from "../types/admin";

// The Rewards pickup desk on synthetic data, for e2e/admin-pickup-desk.spec.ts. It mirrors the
// API's answers: store scope (a plain 403 that never names the store), the 21+ check, idempotent hand-over and
// no-show (the same key replays), and 409 "Already collected at … by …" for a second device.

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
  return {
    id,
    confirmation_code: code,
    status: "pending_pickup",
    member_reference: memberRef,
    item_title: item,
    selected_size: size,
    pickup_store: { id: store.id, name: store.name },
    pickup_date: day,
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

export function createPickupDeskMock(options: {
  staffName: string;
  storeIds: number[] | "all";
  requests: PickupDeskRequest[];
}): Pick<AdminApiClient, "getPickupDesk" | "lookupPickups" | "fulfillPickup" | "markPickupNoShow"> {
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
  ];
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

  return {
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
