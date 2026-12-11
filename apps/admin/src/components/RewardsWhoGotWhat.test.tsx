// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import {
  activityWords,
  guamDay,
  guamTime,
  isMemberCode,
  photoSrc,
  sentBadgeText,
  statusChip,
  tidyMemberCode,
} from "../lib/rewardPickups";
import type {
  AdminPickListResponse,
  AdminRewardRedemption,
  PickupDeskPickup,
} from "../types/admin";
import { RewardPickListPanel } from "./RewardPickListPanel";
import { RewardPickupsPanel } from "./RewardPickupsPanel";
import { RewardsPickupView } from "./RewardsPickupView";

// Slice R5 ("who got what"): the Pickups filters, the warehouse pick list and its Sent mark, the
// desk's photo and sent badge, and the plain words they share. Synthetic data only.

afterEach(cleanup);

describe("rewardPickups words", () => {
  it("says whether the warehouse sent it, in Guam time", () => {
    // 20:00 UTC on Dec 11 is Dec 12 in Guam.
    expect(sentBadgeText("2026-12-11T20:00:00Z")).toBe("Sent from Harmon Dec 12");
    expect(sentBadgeText(null)).toBe("Not sent from Harmon yet");
    expect(sentBadgeText("not a date")).toBe("Not sent from Harmon yet");
  });

  it("shows times and days in Guam time, never the browser's", () => {
    expect(guamTime("2026-12-11T20:05:00Z")).toBe("Dec 12, 6:05 AM");
    expect(guamTime(null)).toBe("");
    expect(guamDay("2026-12-12")).toBe("Sat, Dec 12");
    expect(guamDay("12/12/2026")).toBe("");
  });

  it("words each status plainly", () => {
    expect(statusChip("pending_pickup").label).toBe("Waiting");
    expect(statusChip("fulfilled").label).toBe("Picked up");
    expect(statusChip("no_show").label).toBe("No-show, points refunded");
    expect(statusChip("cancelled").label).toBe("Cancelled");
    expect(statusChip("expired").label).toBe("Expired");
  });

  it("writes the item list's activity line for merch and drawings", () => {
    const counts = { redeemed: 1200, waiting: 3, picked_up: 1197, entries: 0, entrants: 0 };
    expect(activityWords({ kind: "merch", draw_at: null, activity: counts })).toBe(
      "1,200 redeemed · 3 waiting for pickup",
    );
    expect(
      activityWords({
        kind: "raffle",
        draw_at: "2026-12-20T09:00:00Z",
        activity: { ...counts, entries: 148, entrants: 1 },
      }),
    ).toBe("Draw Dec 20 · 148 entries · 1 member");
    expect(activityWords({ kind: "raffle", draw_at: null, activity: undefined })).toBe(
      "No draw date",
    );
    expect(activityWords({ kind: "merch", draw_at: null, activity: undefined })).toBeNull();
  });

  it("tidies and checks a member code", () => {
    expect(tidyMemberCode(" cgr-ab12 cd34ef ")).toBe("CGR-AB12CD34EF");
    expect(isMemberCode("CGR-AB12CD34EF")).toBe(true);
    expect(isMemberCode("CGR-AB12")).toBe(false);
    expect(isMemberCode(`671555${["01", "00"].join("")}`)).toBe(false);
  });

  it("loads a chosen photo, else an older path from Current's site", () => {
    expect(photoSrc({ url: "https://media.example.test/a.webp", path: null, alt: "a" })).toBe(
      "https://media.example.test/a.webp",
    );
    expect(photoSrc({ url: null, path: null, alt: "a" })).toBeNull();
    expect(photoSrc(undefined)).toBeNull();
  });
});

// ---- Pickups list ---------------------------------------------------------------------------

const row: AdminRewardRedemption = {
  id: 9,
  confirmation_code: "CG-ABC234",
  kind: "pickup",
  status: "pending_pickup",
  member_reference: "CGR-•••••XYZ",
  item: {
    id: 1,
    slug: "synthetic-hat",
    title: "Synthetic Hat",
    image: { url: null, path: null, alt: "Synthetic Hat" },
  },
  selected_size: null,
  entries: 1,
  points_spent: 80,
  pickup_store: { id: 5, name: "Synthetic Store" },
  pickup_date: "2027-01-04",
  pickup_window_label: "10 AM – 12 PM",
  expires_at: "2027-01-11T02:00:00Z",
  cancelled_at: null,
  cancel_source: null,
  expired_at: null,
  dispatched_at: null,
  created_at: "2026-12-10T00:00:00Z",
};

function pickupsApi() {
  return {
    listRewardRedemptions: vi.fn(async (filters: { cursor?: string | null } = {}) => ({
      reward_redemptions: filters.cursor
        ? [{ ...row, id: 10, confirmation_code: "CG-DEF234" }]
        : [row],
      next_cursor: filters.cursor ? null : "page-2",
      status_counts: { pending_pickup: 2, fulfilled: 7, no_show: 1, cancelled: 0, expired: 0 },
      filter_items: [{ id: 1, title: "Synthetic Hat", kind: "merch" }],
      filter_stores: [{ id: 5, name: "Synthetic Store" }],
      can_manage: false,
    })),
    exportRewardRedemptions: vi.fn().mockResolvedValue({
      blob: new Blob(["x"], { type: "text/csv" }),
      filename: "rewards-pickups.csv",
      contentType: "text/csv",
    }),
    cancelRewardRedemption: vi.fn(),
  } as unknown as AdminApiClient;
}

describe("Pickups list (slice R5)", () => {
  it("counts each status, filters by item, store and dates, and pages", async () => {
    const api = pickupsApi();
    render(<RewardPickupsPanel api={api} canManage={false} initialFilters={{ itemId: 1 }} />);
    const panel = await screen.findByTestId("reward-redemptions-panel");
    expect(await within(panel).findByText("CG-ABC234")).toBeTruthy();
    expect(api.listRewardRedemptions).toHaveBeenCalledWith(
      expect.objectContaining({ item_id: 1, status: "pending_pickup" }),
    );
    const chips = within(panel).getByTestId("pickup-status-chips");
    expect(within(chips).getByRole("button", { name: /^Picked up 7/ })).toBeTruthy();
    expect(within(chips).getByRole("button", { name: /^All 10/ })).toBeTruthy();
    expect(within(panel).getByTestId("redemption-times").textContent).toContain(
      "Booked Dec 10, 10:00 AM",
    );
    expect(within(panel).getByTestId("redemption-times").textContent).toContain(
      "Not sent to the store yet",
    );

    fireEvent.change(within(panel).getByLabelText("Store"), { target: { value: "5" } });
    fireEvent.change(within(panel).getByLabelText("Booked from"), {
      target: { value: "2026-12-01" },
    });
    await waitFor(() =>
      expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ item_id: 1, store_id: 5, from: "2026-12-01" }),
      ),
    );

    fireEvent.click(await within(panel).findByRole("button", { name: "Show more" }));
    expect(await within(panel).findByText("CG-DEF234")).toBeTruthy();
    expect(within(panel).getByText("CG-ABC234")).toBeTruthy();
    expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "page-2", store_id: 5 }),
    );
    expect(within(panel).queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("asks for a whole member code before searching, and downloads the filtered list", async () => {
    const api = pickupsApi();
    render(<RewardPickupsPanel api={api} canManage={false} />);
    const panel = await screen.findByTestId("reward-redemptions-panel");
    await within(panel).findByText("CG-ABC234");
    const calls = (api.listRewardRedemptions as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.change(within(panel).getByLabelText(/Member code/), {
      target: { value: `671 555 ${["01", "00"].join("")}` },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Find" }));
    expect(await within(panel).findByText(/Type the whole member code/)).toBeTruthy();
    expect((api.listRewardRedemptions as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);

    fireEvent.change(within(panel).getByLabelText(/Member code/), {
      target: { value: "cgr-ab12cd34ef" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Find" }));
    await waitFor(() =>
      expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ member: "CGR-AB12CD34EF" }),
      ),
    );
    await within(panel).findByText("CG-ABC234");
    fireEvent.click(within(panel).getByRole("button", { name: "Download spreadsheet" }));
    await waitFor(() =>
      expect(api.exportRewardRedemptions).toHaveBeenCalledWith(
        expect.objectContaining({ member: "CGR-AB12CD34EF", status: "pending_pickup" }),
      ),
    );
    expect(await within(panel).findByText(/Members show by code only/)).toBeTruthy();
  });
});

// ---- Pick list -------------------------------------------------------------------------------

function pickList(overrides: Partial<AdminPickListResponse> = {}): AdminPickListResponse {
  return {
    from: "2026-12-12",
    to: "2026-12-12",
    today: "2026-12-11",
    can_mark_sent: true,
    store_choices: [
      { id: 5, name: "Synthetic Store A" },
      { id: 6, name: "Synthetic Store B" },
    ],
    stores: [
      {
        store: { id: 5, name: "Synthetic Store A", village: "Tamuning" },
        total: 3,
        sent: 1,
        lines: [
          {
            item: { id: 1, title: "Synthetic Hat", image: { url: null, path: null, alt: "Hat" } },
            size: null,
            count: 2,
            sent_count: 0,
            waiting_count: 2,
            pickup_dates: ["2026-12-12"],
            waiting_ids: [11, 12],
            sent_ids: [],
            last_sent_at: null,
          },
          {
            item: { id: 2, title: "Synthetic Tee", image: { url: null, path: null, alt: "Tee" } },
            size: "M",
            count: 1,
            sent_count: 1,
            waiting_count: 0,
            pickup_dates: ["2026-12-12"],
            waiting_ids: [],
            sent_ids: [13],
            last_sent_at: "2026-12-11T20:00:00Z",
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("To send to stores (slice R5)", () => {
  it("groups by store, item and size, marks a line or the whole store sent, and undoes", async () => {
    const api = {
      getPickList: vi.fn().mockResolvedValue(pickList()),
      markPickListSent: vi.fn().mockResolvedValue({ changed: 2, sent: true }),
    } as unknown as AdminApiClient;
    render(<RewardPickListPanel api={api} />);
    const sheet = await screen.findByTestId("pick-list-sheet");
    const store = await within(sheet).findByTestId("pick-list-store");
    expect(within(store).getByTestId("pick-list-store-summary").textContent).toBe(
      "3 items · 2 still to send",
    );
    const lines = within(store).getAllByTestId("pick-list-line");
    expect(lines[0]!.textContent).toContain("2 × Synthetic Hat");
    expect(lines[0]!.textContent).toContain("Not sent yet");
    expect(lines[1]!.textContent).toContain("Size M");
    expect(lines[1]!.textContent).toContain("Sent Dec 12");

    fireEvent.click(
      within(lines[0]!).getByRole("button", {
        name: "Mark Synthetic Hat sent to Synthetic Store A",
      }),
    );
    await waitFor(() => expect(api.markPickListSent).toHaveBeenCalledWith(5, [11, 12], true));
    expect(await screen.findByText("Marked 2 pickups as sent to Synthetic Store A.")).toBeTruthy();

    fireEvent.click(
      within(lines[1]!).getByRole("button", {
        name: "Undo sent for Synthetic Tee size M at Synthetic Store A",
      }),
    );
    await waitFor(() => expect(api.markPickListSent).toHaveBeenLastCalledWith(5, [13], false));

    fireEvent.click(
      within(store).getByRole("button", { name: "Mark all sent to Synthetic Store A" }),
    );
    await waitFor(() => expect(api.markPickListSent).toHaveBeenLastCalledWith(5, [11, 12], true));
  });

  it("asks for the chosen range, prints, and shows no Sent buttons to read-only desk staff", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const api = {
      getPickList: vi
        .fn()
        .mockResolvedValue(
          pickList({ can_mark_sent: false, store_choices: [{ id: 5, name: "Synthetic Store A" }] }),
        ),
      markPickListSent: vi.fn(),
    } as unknown as AdminApiClient;
    render(<RewardPickListPanel api={api} />);
    const store = await screen.findByTestId("pick-list-store");
    expect(within(store).queryByRole("button", { name: /Mark|Undo/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Through"), { target: { value: "2099-01-07" } });
    await waitFor(() =>
      expect(api.getPickList).toHaveBeenLastCalledWith(
        expect.objectContaining({ to: "2099-01-07" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it("says plainly when nothing needs to go out", async () => {
    const api = {
      getPickList: vi.fn().mockResolvedValue(pickList({ stores: [] })),
      markPickListSent: vi.fn(),
    } as unknown as AdminApiClient;
    render(<RewardPickListPanel api={api} />);
    expect(await screen.findByText(/Nothing to send for Sat, Dec 12/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Print" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

// ---- Pickup desk -----------------------------------------------------------------------------

function deskPickup(overrides: Partial<PickupDeskPickup> = {}): PickupDeskPickup {
  return {
    id: 9,
    confirmation_code: "CG-ABC234",
    status: "pending_pickup",
    member_reference: "CGR-•••••XYZ",
    item_title: "Synthetic Hat",
    item_image: { url: "https://media.example.test/hat.webp", path: null, alt: "Red hat" },
    dispatched_at: "2026-12-11T20:00:00Z",
    selected_size: null,
    pickup_store: { id: 5, name: "Synthetic Store A" },
    pickup_date: "2026-12-12",
    pickup_window_label: "1 – 3 PM",
    pickup_window_ends_at: "2026-12-12T05:00:00Z",
    window_over: false,
    expires_at: "2026-12-19T05:00:00Z",
    collected_at: null,
    collected_by: null,
    no_show_at: null,
    no_show_by: null,
    cancelled_at: null,
    expired_at: null,
    ...overrides,
  };
}

describe("Pickup desk photo and sent badge (slice R5)", () => {
  it("shows the item photo on the card and whether the warehouse sent it", async () => {
    window.localStorage.clear();
    const api = {
      getPickupDesk: vi.fn().mockResolvedValue({
        stores: [{ id: 5, name: "Synthetic Store A", village: "Tamuning", active: true }],
        store_fixed: true,
        store_id: 5,
        today: "2026-12-11",
        pending: [
          deskPickup(),
          deskPickup({ id: 10, confirmation_code: "CG-DEF234", dispatched_at: null }),
        ],
        done_today: [],
      }),
      lookupPickups: vi.fn().mockResolvedValue({ pickups: [deskPickup()] }),
    } as unknown as AdminApiClient;
    render(<RewardsPickupView api={api} refreshMs={0} />);
    const today = await screen.findByTestId("pickup-today");
    const badges = await within(today).findAllByTestId("pickup-sent-badge");
    expect(badges.map((b) => b.textContent)).toEqual([
      "Sent from Harmon Dec 12",
      "Not sent from Harmon yet",
    ]);

    fireEvent.change(screen.getByLabelText("Pickup code or phone number"), {
      target: { value: "CG-ABC234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    const card = await screen.findByTestId("pickup-card");
    const photo = within(card).getByTestId("pickup-photo");
    expect(photo.querySelector("img")?.getAttribute("src")).toBe(
      "https://media.example.test/hat.webp",
    );
    expect(within(card).getByRole("img", { name: "Red hat" })).toBeTruthy();
    expect(within(card).getByTestId("pickup-sent-badge").textContent).toBe(
      "Sent from Harmon Dec 12",
    );
  });

  it("shows a placeholder when the item has no photo, and no badge once collected", async () => {
    window.localStorage.clear();
    const collected = deskPickup({
      item_image: { url: null, path: null, alt: "Synthetic Hat" },
      status: "fulfilled",
      collected_at: "2026-12-11T01:00:00Z",
      collected_by: "Sam Example",
    });
    const api = {
      getPickupDesk: vi.fn().mockResolvedValue({
        stores: [{ id: 5, name: "Synthetic Store A", village: "Tamuning", active: true }],
        store_fixed: true,
        store_id: 5,
        today: "2026-12-11",
        pending: [],
        done_today: [],
      }),
      lookupPickups: vi.fn().mockResolvedValue({ pickups: [collected] }),
    } as unknown as AdminApiClient;
    render(<RewardsPickupView api={api} refreshMs={0} />);
    fireEvent.change(await screen.findByLabelText("Pickup code or phone number"), {
      target: { value: "CG-ABC234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    const card = await screen.findByTestId("pickup-card");
    expect(within(card).getByTestId("pickup-photo").getAttribute("data-empty")).toBe("true");
    expect(within(card).getByText("No photo of this item")).toBeTruthy();
    expect(within(card).queryByTestId("pickup-sent-badge")).toBeNull();
  });
});
