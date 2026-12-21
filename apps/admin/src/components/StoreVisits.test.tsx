// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import type { AdminPickupStore, PickupDeskPickup, PickupDeskResponse } from "../types/admin";
import type { StoreVisitDays } from "../types/visits";
import { PickupStoresPanel } from "./PickupStoresPanel";
import { RewardsPickupView } from "./RewardsPickupView";
import { StoreVisitRulesPanel } from "./StoreVisitRulesPanel";
import { visitRulesFrom } from "../lib/storeVisits";

// Slice R4: dated store visits on the staff side. Stores, codes and members are synthetic.

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

const STORE = { id: 5, name: "Synthetic Store A", village: "Tamuning", active: true };

function pickup(overrides: Partial<PickupDeskPickup> = {}): PickupDeskPickup {
  return {
    id: 9,
    confirmation_code: "CG-ABC234",
    status: "pending_pickup",
    member_reference: "CGR-•••••XYZ",
    item_title: "Synthetic Hat",
    selected_size: null,
    pickup_store: { id: 5, name: "Synthetic Store A" },
    pickup_date: "2026-12-10",
    pickup_window: "1300-1500",
    pickup_window_label: "1 – 3 PM",
    pickup_window_ends_at: "2026-12-10T05:00:00Z",
    window_over: true,
    expires_at: "2026-12-17T05:00:00Z",
    collected_at: null,
    collected_by: null,
    no_show_at: null,
    no_show_by: null,
    cancelled_at: null,
    expired_at: null,
    visit_missed_at: null,
    ...overrides,
  };
}

function desk(extra: Partial<PickupDeskResponse> = {}): PickupDeskResponse {
  return {
    stores: [STORE],
    store_fixed: true,
    store_id: 5,
    today: "2026-12-10",
    pending: [],
    done_today: [],
    missed_visit_policy: "hold",
    ...extra,
  };
}

function visitDays(date: string, extra: Partial<StoreVisitDays> = {}): StoreVisitDays {
  return {
    store_id: 5,
    date,
    today: "2026-12-10",
    closed: false,
    pickup_day: true,
    capacity: 2,
    rules: {
      window_minutes: 120,
      days_ahead: 14,
      same_day: true,
      lead_minutes: 60,
      missed_policy: "hold",
    },
    windows: [
      {
        id: "1000-1200",
        label: "10 AM – 12 PM",
        open: false,
        reason: "full",
        booked: 2,
        capacity: 2,
      },
      { id: "1300-1500", label: "1 – 3 PM", open: true, reason: null, booked: 1, capacity: 2 },
    ],
    days: [
      { date: "2026-12-10", waiting: 1 },
      { date: "2026-12-11", waiting: 0 },
    ],
    visits: [pickup({ pickup_date: date, window_over: false })],
    ...extra,
  };
}

/** A desk whose lookups answer with the pickup as it is now (after each action). */
function makeApi(overrides: Partial<AdminApiClient> = {}, start: PickupDeskPickup = pickup()) {
  let current = start;
  return {
    getPickupDesk: vi.fn().mockResolvedValue(desk()),
    lookupPickups: vi.fn(async () => ({ pickups: [current] })),
    fulfillPickup: vi.fn(),
    markPickupNoShow: vi.fn(async (_id: number, input: { returnPoints?: boolean }) => {
      current = input.returnPoints
        ? pickup({ status: "no_show", no_show_at: "2026-12-10T06:00:00Z", no_show_by: "Staff" })
        : pickup({ visit_missed_at: "2026-12-10T06:00:00Z" });
      return { pickup: current, replayed: false };
    }),
    getPickupVisits: vi.fn(async (_store: number, date?: string | null) =>
      visitDays(date ?? "2026-12-10"),
    ),
    rebookPickup: vi.fn(
      async (_id: number, input: { pickupDate: string; pickupWindow: string }) => {
        current = pickup({
          pickup_date: input.pickupDate,
          pickup_window: input.pickupWindow,
          window_over: false,
        });
        return { pickup: current, changed: true };
      },
    ),
    ...overrides,
  } as unknown as AdminApiClient;
}

async function openCard(api: AdminApiClient) {
  render(<RewardsPickupView api={api} refreshMs={0} />);
  const input = await screen.findByLabelText("Pickup code or phone number");
  fireEvent.change(input, { target: { value: "CG-ABC234" } });
  fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
  return screen.findByTestId("pickup-card");
}

describe("missed visits at the desk (hold)", () => {
  it("marks a visit missed with the points held, then returns them on request", async () => {
    const api = makeApi();
    const card = await openCard(api);
    fireEvent.click(within(card).getByRole("button", { name: "Missed visit" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Mark CG-ABC234 as missed?" });
    expect(dialog.textContent).toContain("Their points stay held");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark missed" }));
    await screen.findByTestId("pickup-missed-badge");
    expect(api.markPickupNoShow).toHaveBeenCalledWith(9, {
      idempotencyKey: expect.any(String),
      overrideWindow: false,
    });
    const missed = screen.getByTestId("pickup-card");
    expect(within(missed).queryByRole("button", { name: "Missed visit" })).toBeNull();

    fireEvent.click(within(missed).getByRole("button", { name: "Return points" }));
    const ask = await screen.findByRole("alertdialog", {
      name: "Return the points for CG-ABC234?",
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Return points" }));
    await waitFor(() =>
      expect(api.markPickupNoShow).toHaveBeenLastCalledWith(9, {
        idempotencyKey: expect.any(String),
        overrideWindow: false,
        returnPoints: true,
      }),
    );
    expect(await screen.findByText("No-show")).toBeTruthy();
  });

  it("shows no expiry date under the hold rule (nothing expires on its own)", async () => {
    const card = await openCard(makeApi());
    expect(within(card).queryByText("Expires")).toBeNull();
  });

  it("closes a missed prize visit as a no-show, in prize words", async () => {
    const prize = pickup({ prize: true, visit_missed_at: "2026-12-10T06:00:00Z" });
    const api = makeApi({}, prize);
    const card = await openCard(api);
    expect(within(card).queryByRole("button", { name: "Return points" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Close as no-show" }));
    const ask = await screen.findByRole("alertdialog", { name: "Close CG-ABC234 as a no-show?" });
    expect(ask.textContent).not.toContain("points");
    fireEvent.click(within(ask).getByRole("button", { name: "Close as no-show" }));
    await waitFor(() =>
      expect(api.markPickupNoShow).toHaveBeenLastCalledWith(9, {
        idempotencyKey: expect.any(String),
        overrideWindow: false,
        returnPoints: true,
      }),
    );
  });

  it("keeps the old no-show wording and expiry date when missed visits give the points back", async () => {
    const api = makeApi({
      getPickupDesk: vi.fn().mockResolvedValue(desk({ missed_visit_policy: "refund" })),
    });
    const card = await openCard(api);
    expect(within(card).getByText("Expires")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "No-show" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Mark CG-ABC234 as a no-show?",
    });
    expect(dialog.textContent).toContain("gets their points back");
  });

  it("rebooks a visit into an open time; a full time can't be picked", async () => {
    const api = makeApi({}, pickup({ visit_missed_at: "2026-12-10T06:00:00Z" }));
    const card = await openCard(api);
    fireEvent.click(within(card).getByRole("button", { name: "Rebook" }));
    const dialog = await screen.findByTestId("rebook-dialog");
    await waitFor(() => expect(api.getPickupVisits).toHaveBeenCalledWith(5, null));
    fireEvent.change(within(dialog).getByLabelText("Day"), { target: { value: "2026-12-11" } });
    await waitFor(() => expect(api.getPickupVisits).toHaveBeenLastCalledWith(5, "2026-12-11"));
    const full = (await within(dialog).findByRole("radio", { name: /10 AM/ })) as HTMLInputElement;
    expect(full.disabled).toBe(true);
    expect(within(dialog).getByText("Full")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: /1 – 3 PM/ }));
    fireEvent.click(screen.getByTestId("rebook-save"));
    await waitFor(() =>
      expect(api.rebookPickup).toHaveBeenCalledWith(9, {
        pickupDate: "2026-12-11",
        pickupWindow: "1300-1500",
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("rebook-dialog")).toBeNull());
    expect(screen.queryByTestId("pickup-missed-badge")).toBeNull();
  });
});

describe("rebooking from a day that can't be booked", () => {
  it("starts on the first bookable day, and words a closed time as Closed", async () => {
    const getPickupVisits = vi.fn(async (_store: number, date?: string | null) =>
      date
        ? visitDays(date, {
            days: [
              { date: "2026-12-11", waiting: 0 },
              { date: "2026-12-12", waiting: 0 },
            ],
            windows: [
              { id: "1000-1200", label: "10 AM – 12 PM", open: false, reason: "closed", booked: 0 },
              { id: "1300-1500", label: "1 – 3 PM", open: true, reason: null, booked: 0 },
            ],
          })
        : visitDays("2026-12-10", {
            closed: true,
            days: [
              { date: "2026-12-11", waiting: 0 },
              { date: "2026-12-12", waiting: 0 },
            ],
          }),
    );
    const api = makeApi({ getPickupVisits }, pickup({ visit_missed_at: "2026-12-10T06:00:00Z" }));
    const card = await openCard(api);
    fireEvent.click(within(card).getByRole("button", { name: "Rebook" }));
    const dialog = await screen.findByTestId("rebook-dialog");
    await waitFor(() => expect(getPickupVisits).toHaveBeenLastCalledWith(5, "2026-12-11"));
    const day = within(dialog).getByLabelText("Day") as HTMLSelectElement;
    await waitFor(() => expect(day.value).toBe("2026-12-11"));
    expect(Array.from(day.options).map((o) => o.value)).toEqual(["2026-12-11", "2026-12-12"]);
    const closed = (await within(dialog).findByRole("radio", {
      name: /10 AM/,
    })) as HTMLInputElement;
    expect(closed.disabled).toBe(true);
    expect(closed.closest("label")?.textContent).toBe("10 AM – 12 PMClosed");
  });
});

describe("visits by day", () => {
  it("lists one day's visits time by time with how full each time is, and opens one", async () => {
    const api = makeApi();
    render(<RewardsPickupView api={api} refreshMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Visits by day" }));
    const schedule = await screen.findByTestId("visit-schedule");
    await within(schedule).findByText("2 of 2 booked");
    expect(within(schedule).getByText("1 of 2 booked")).toBeTruthy();
    const rows = within(schedule).getAllByTestId("visit-row");
    expect(rows).toHaveLength(1);
    fireEvent.change(within(schedule).getByLabelText("Day"), { target: { value: "2026-12-11" } });
    await waitFor(() => expect(api.getPickupVisits).toHaveBeenLastCalledWith(5, "2026-12-11"));
    fireEvent.click(
      await within(schedule).findByRole("button", { name: "Open CG-ABC234, Synthetic Hat" }),
    );
    expect(await screen.findByTestId("pickup-card")).toBeTruthy();
  });

  it("keeps past and closed days that still have visits, and says Missed only while waiting", async () => {
    const api = makeApi({
      getPickupVisits: vi.fn(async (_store: number, date?: string | null) =>
        visitDays(date ?? "2026-12-10", {
          schedule_days: [
            {
              date: "2026-12-08",
              waiting: 1,
              visits: 1,
              bookable: false,
              closed: false,
              past: true,
            },
            {
              date: "2026-12-10",
              waiting: 1,
              visits: 2,
              bookable: true,
              closed: false,
              past: false,
            },
            {
              date: "2026-12-12",
              waiting: 1,
              visits: 1,
              bookable: false,
              closed: true,
              past: false,
            },
          ],
          visits: [
            pickup({ pickup_date: date ?? "2026-12-10", window_over: false }),
            pickup({
              id: 10,
              confirmation_code: "CG-DEF567",
              status: "fulfilled",
              visit_missed_at: "2026-12-10T06:00:00Z",
              pickup_date: date ?? "2026-12-10",
            }),
          ],
        }),
      ),
    });
    render(<RewardsPickupView api={api} refreshMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Visits by day" }));
    const schedule = await screen.findByTestId("visit-schedule");
    await within(schedule).findByText("2 of 2 booked");
    const options = within(within(schedule).getByLabelText("Day")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining("(past) · 1 waiting"),
      expect.stringContaining("(today) · 1 waiting"),
      expect.stringContaining("(closed) · 1 waiting"),
    ]);
    expect(within(schedule).queryByText("Missed")).toBeNull();
    expect(within(schedule).getByText("Collected")).toBeTruthy();
  });
});

describe("store visit rules", () => {
  const rules = {
    rewards_daily_points_cap: null,
    rewards_visit_window_minutes: 120,
    rewards_visit_days_ahead: 14,
    rewards_visit_same_day: false,
    rewards_visit_lead_minutes: 60,
    rewards_missed_visit_policy: "hold" as const,
    updated_at: "2026-12-10T00:00:00Z",
  };
  const initial = {
    window: 120,
    daysAhead: 14,
    sameDay: false,
    lead: 60,
    missed: "hold" as const,
  };

  it("sends only the rules that changed", async () => {
    const updateVisitRules = vi.fn(async () => ({
      reward_rules: {
        ...rules,
        rewards_visit_days_ahead: 21,
        rewards_visit_same_day: true,
        rewards_missed_visit_policy: "refund" as const,
      },
    }));
    const api = { updateVisitRules } as unknown as AdminApiClient;
    render(<StoreVisitRulesPanel api={api} canManage initial={initial} />);
    fireEvent.change(screen.getByLabelText("Days ahead"), { target: { value: "21" } });
    fireEvent.change(screen.getByLabelText("Same-day booking"), { target: { value: "on" } });
    fireEvent.change(screen.getByLabelText("Missed visits"), { target: { value: "refund" } });
    fireEvent.click(screen.getByRole("button", { name: "Save visit rules" }));
    await screen.findByText(/New bookings follow these rules now/);
    expect(updateVisitRules).toHaveBeenCalledWith({
      rewards_visit_days_ahead: 21,
      rewards_visit_same_day: true,
      rewards_missed_visit_policy: "refund",
    });
  });

  it("refuses days ahead outside 1 to 60 without saving", () => {
    const updateVisitRules = vi.fn();
    const api = { updateVisitRules } as unknown as AdminApiClient;
    render(<StoreVisitRulesPanel api={api} canManage initial={initial} />);
    fireEvent.change(screen.getByLabelText("Days ahead"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Save visit rules" }));
    expect(screen.getByText("Type a whole number of days, from 1 to 60.")).toBeTruthy();
    expect(updateVisitRules).not.toHaveBeenCalled();
  });

  it("tells viewers the rules in words", () => {
    render(
      <StoreVisitRulesPanel
        api={{} as AdminApiClient}
        canManage={false}
        initial={{ ...initial, window: 90 }}
      />,
    );
    expect(screen.getByTestId("visit-rules-summary").textContent).toContain(
      "Visit times are 90 minutes long; members book from tomorrow up to 14 days ahead; a time starting within 1 hour can't be booked; a missed visit keeps its points",
    );
  });

  it("starts from today's behavior when nothing is set", () => {
    render(
      <StoreVisitRulesPanel
        api={{} as AdminApiClient}
        canManage={false}
        initial={visitRulesFrom({ rewards_daily_points_cap: null, updated_at: null } as never)}
      />,
    );
    expect(screen.getByTestId("visit-rules-summary").textContent).toContain(
      "Visit times are 2 hours long; members book from tomorrow up to 21 days ahead; any time that hasn't started can be booked; a missed visit's points go back (at a no-show, or 7 days after the time)",
    );
  });
});

describe("store capacity and closed dates", () => {
  const store: AdminPickupStore = {
    id: 5,
    slug: "synthetic-store-a",
    name: "Synthetic Store A",
    village: "Tamuning",
    address: null,
    hours_text: null,
    pickup_slots: [{ start: "10:00", end: "18:00" }],
    pickup_weekdays: [1, 2, 3, 4, 5],
    sort_order: 0,
    active: true,
    visit_window_capacity: null,
    closed_dates: [],
  };

  it("saves a per-time limit and a closed date, and checks the limit first", async () => {
    const updatePickupStore = vi.fn(async () => ({ pickup_store: store }));
    const api = {
      listPickupStores: vi.fn().mockResolvedValue({ pickup_stores: [store], can_manage: true }),
      updatePickupStore,
    } as unknown as AdminApiClient;
    render(<PickupStoresPanel api={api} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic Store A" }));
    const editor = await screen.findByTestId("pickup-store-editor");
    const limit = within(editor).getByLabelText("Most visits per pickup time (optional)");
    fireEvent.change(limit, { target: { value: "0" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save store" }));
    expect(await within(editor).findByText(/Most visits per time is a whole number/)).toBeTruthy();
    expect(updatePickupStore).not.toHaveBeenCalled();

    fireEvent.change(limit, { target: { value: "8" } });
    fireEvent.change(within(editor).getByLabelText("Add a closed date"), {
      target: { value: "2026-12-25" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Add date" }));
    expect(within(editor).getByText("Fri, Dec 25, 2026")).toBeTruthy();
    fireEvent.click(within(editor).getByRole("button", { name: "Save store" }));
    await waitFor(() =>
      expect(updatePickupStore).toHaveBeenCalledWith(5, {
        visit_window_capacity: 8,
        closed_dates: ["2026-12-25"],
      }),
    );
  });
});
