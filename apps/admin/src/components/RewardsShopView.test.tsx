// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminPickupStore, AdminRewardItem, AdminRewardRedemption } from "../types/admin";
import { RewardsShopView } from "./RewardsShopView";
import { fakeGetPhotoPicker, pickerOption } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

const NOTICE = "Demo — Official Rules / AMOE required before live launch";

const hat: AdminRewardItem = {
  id: 1,
  slug: "synthetic-hat",
  title: "Synthetic Hat",
  short_name: "hat",
  description: null,
  kind: "merch",
  category: "hats",
  also_in: [],
  category_id: 1,
  also_in_ids: [],
  brand_id: null,
  brand: null,
  points_cost: 80,
  sizes: [],
  stock_qty: 0,
  out_of_stock: true,
  per_member_limit: null,
  draw_at: null,
  official_rules_url: null,
  sase_amoe_instructions: null,
  entries_open: null,
  is_new: false,
  on_ladder: true,
  image_path: "merch/hat.webp",
  image_alt: "A hat",
  media_id: null,
  image_framed: false,
  image: { path: "merch/hat.webp", url: null, alt: "A hat", framed: false },
  position: 10,
  active: true,
  is_sample: true,
  raffle_notice: null,
  prize_content_attested: true,
  updated_at: "2026-12-10T00:00:00Z",
};

const CATEGORIES = [
  { id: 1, slug: "hats", name: "Hats", active: true, system: false },
  { id: 5, slug: "raffle", name: "Prize drawings", active: true, system: true },
];

const raffle: AdminRewardItem = {
  ...hat,
  id: 2,
  slug: "synthetic-raffle",
  title: "Synthetic Canopy",
  kind: "raffle",
  category: "raffle",
  category_id: 5,
  stock_qty: 1,
  out_of_stock: false,
  raffle_notice: NOTICE,
};

const store: AdminPickupStore = {
  id: 5,
  slug: "synthetic-store",
  name: "Synthetic Store",
  village: "Tamuning",
  address: "Synthetic address",
  hours_text: "10–6",
  pickup_slots: [{ start: "10:00", end: "12:00" }],
  pickup_weekdays: [1, 3, 5],
  sort_order: 10,
  active: true,
  waiting_pickups: 0,
  staff_count: 0,
  in_use: false,
};

const pending: AdminRewardRedemption = {
  id: 9,
  confirmation_code: "CG-ABC234",
  kind: "pickup",
  status: "pending_pickup",
  member_reference: "CGR-•••••XYZ",
  item: { id: 1, slug: "synthetic-hat", title: "Synthetic Hat" },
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
  created_at: "2026-12-10T00:00:00Z",
};

/**
 * A small fake server for the pickups list: it answers per filter and remembers cancellations,
 * so the tests check what staff actually see under each filter.
 */
function pickupsServer(rows: AdminRewardRedemption[], canManage: boolean) {
  const state = rows.map((r) => ({ ...r }));
  return {
    list: vi.fn(async ({ status, q }: { status?: string; q?: string } = {}) => ({
      reward_redemptions: state.filter(
        (r) => (!status || r.status === status) && (!q || r.confirmation_code === q),
      ),
      status_counts: Object.fromEntries(
        ["pending_pickup", "fulfilled", "cancelled", "expired", "entered", "no_show"].map((st) => [
          st,
          state.filter((r) => r.status === st && (!q || r.confirmation_code === q)).length,
        ]),
      ),
      next_cursor: null,
      can_manage: canManage,
    })),
    cancel: vi.fn(async (id: number) => {
      const row = state.find((r) => r.id === id)!;
      row.status = "cancelled";
      return { reward_redemption: { ...row } };
    }),
  };
}

function makeApi(canManage: boolean) {
  const pickups = pickupsServer([pending], canManage);
  return {
    listRewardItems: vi.fn().mockResolvedValue({
      reward_items: [hat, raffle],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      bookable_store_count: 1,
      platform_mode: "preview",
      can_manage: canManage,
    }),
    createRewardItem: vi.fn().mockResolvedValue({ reward_item: hat }),
    updateRewardItem: vi.fn().mockResolvedValue({ reward_item: hat }),
    deleteRewardItem: vi.fn().mockResolvedValue({ deleted: true, id: 1 }),
    listPickupStores: vi.fn().mockResolvedValue({ pickup_stores: [store], can_manage: canManage }),
    createPickupStore: vi.fn(),
    updatePickupStore: vi.fn().mockResolvedValue({ pickup_store: store }),
    deletePickupStore: vi.fn().mockResolvedValue({ deleted: true, id: store.id }),
    listRewardRedemptions: pickups.list,
    cancelRewardRedemption: pickups.cancel,
    getPhotoPicker: fakeGetPhotoPicker([
      pickerOption(81, { alt_text: "Synthetic cap on a table" }),
    ]),
  } as unknown as AdminApiClient;
}

function renderView(api: AdminApiClient, manage: boolean) {
  render(
    <RewardsShopView
      api={api}
      canViewCatalog
      canManageCatalog={manage}
      canViewRedemptions
      canManageRedemptions={manage}
    />,
  );
}

describe("RewardsShopView", () => {
  it("shows view-only staff every list with no write controls", async () => {
    const api = makeApi(false);
    renderView(api, false);
    const items = await screen.findByTestId("reward-items-panel");
    expect(await within(items).findByText("Synthetic Hat")).toBeTruthy();
    expect(within(items).getAllByTestId("reward-item-row")[0]!.textContent).toContain(
      "Out of stock",
    );
    expect(within(items).getAllByText(NOTICE).length).toBeGreaterThan(0);
    expect(
      within(items).queryByRole("button", { name: /Add merch item|Add prize drawing|Edit|Delete/ }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    const stores = await screen.findByTestId("pickup-stores-panel");
    expect(await within(stores).findByText("Synthetic Store")).toBeTruthy();
    expect(within(stores).queryByRole("button", { name: /New store|Edit/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const pickups = await screen.findByTestId("reward-redemptions-panel");
    expect(await within(pickups).findByText(/CG-ABC234/)).toBeTruthy();
    expect(within(pickups).getByText(/CGR-•••••XYZ/)).toBeTruthy();
    expect(within(pickups).queryByRole("button", { name: /Cancel pickup/ })).toBeNull();
  });

  it("lets a manager edit the catalog and cancel a pending pickup after confirming", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    expect(within(items).getByRole("button", { name: "Add merch item" })).toBeTruthy();
    expect(within(items).getByRole("button", { name: "Add prize drawing" })).toBeTruthy();
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.change(screen.getByLabelText("In stock"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ stock_qty: 12 }),
      ),
    );
    // Saved: the editor closes, so switching tabs doesn't ask about unsaved changes.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save item" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const pickups = await screen.findByTestId("reward-redemptions-panel");
    fireEvent.click(
      await within(pickups).findByRole("button", { name: "Cancel pickup CG-ABC234" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel and refund" }));
    await waitFor(() => expect(api.cancelRewardRedemption).toHaveBeenCalledWith(9));
  });

  it("exposes the official rules link and AMOE instructions on a raffle and sends both", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Canopy");
    expect(
      within(items).getByText(/Needs a draw date, official rules and free mail-in entry/),
    ).toBeTruthy();
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[1]!);
    fireEvent.change(screen.getByLabelText("Official rules link (https)"), {
      target: { value: "https://example.test/rules" },
    });
    fireEvent.change(screen.getByLabelText("Free mail-in entry instructions"), {
      target: { value: "Mail a 3 x 5 card with a SASE." },
    });
    // This older drawing has no draw date yet: the editor asks for one (slice R6).
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(screen.getByText("Pick the day the winners are drawn.")).toBeTruthy();
    expect(api.updateRewardItem).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Draw date"), { target: { value: "2027-01-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        2,
        expect.objectContaining({
          official_rules_url: "https://example.test/rules",
          sase_amoe_instructions: "Mail a 3 x 5 card with a SASE.",
        }),
      ),
    );
  });

  it("keeps a raffle's stored draw time on a title-only save, and sends the opened version", async () => {
    const api = makeApi(true);
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      reward_items: [{ ...raffle, draw_at: "2027-01-03T16:00:00Z" }],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      can_manage: true,
    });
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Canopy");
    fireEvent.click(within(items).getByRole("button", { name: /Edit/ }));
    // 2027-01-03T16:00Z is Jan 4 at 2 AM in Guam: the date shown is Guam's.
    expect((screen.getByLabelText("Draw date") as HTMLInputElement).value).toBe("2027-01-04");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed Canopy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        2,
        expect.objectContaining({
          draw_at: "2027-01-03T16:00:00Z",
          expected_updated_at: raffle.updated_at,
        }),
      ),
    );
  });

  it("never offers to switch a saved drawing to merch (slice R6)", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Canopy");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[1]!);
    expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
    expect(screen.queryByLabelText("Category")).toBeNull();
    expect(screen.getByTestId("reward-item-type").textContent).toContain("Prize drawing");
  });

  it("won't switch editors while a save is out", async () => {
    const api = makeApi(true);
    let finish: (v: unknown) => void = () => {};
    (api.updateRewardItem as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(
        within(items)
          .getAllByRole("button", { name: /Edit/ })
          .every((b) => (b as HTMLButtonElement).disabled),
      ).toBe(true),
    );
    finish({ reward_item: hat });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save item" })).toBeNull());
  });

  it("finds a pickup by confirmation code, and reloads the filter showing after a cancel", async () => {
    const api = makeApi(true);
    let finishCancel: (v: unknown) => void = () => {};
    (api.cancelRewardRedemption as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => {
        finishCancel = resolve;
      }),
    );
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const pickups = await screen.findByTestId("reward-redemptions-panel");
    fireEvent.change(within(pickups).getByLabelText("Pickup code"), {
      target: { value: "cg-abc234" },
    });
    fireEvent.click(within(pickups).getByRole("button", { name: "Find" }));
    await waitFor(() =>
      expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "pending_pickup", q: "CG-ABC234" }),
      ),
    );

    fireEvent.click(
      await within(pickups).findByRole("button", { name: "Cancel pickup CG-ABC234" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel and refund" }));
    const list = api.listRewardRedemptions as ReturnType<typeof vi.fn>;
    const before = list.mock.calls.length;
    fireEvent.click(within(pickups).getByRole("button", { name: /^Picked up/ }));
    finishCancel({ reward_redemption: { ...pending, status: "cancelled" } });
    // One load for the filter change, one after the cancel: both for the filter showing now.
    await waitFor(() => expect(list.mock.calls.length).toBe(before + 2));
    for (const [filters] of list.mock.calls.slice(before))
      expect(filters).toEqual(expect.objectContaining({ status: "fulfilled", q: "CG-ABC234" }));
    // Under "Picked up" the cancelled pickup isn't listed, and no Cancel action shows.
    await waitFor(() => expect(within(pickups).getByText(/No pickups match/)).toBeTruthy());
    expect(within(pickups).queryByRole("button", { name: /Cancel pickup/ })).toBeNull();
    fireEvent.click(within(pickups).getByRole("button", { name: /^Cancelled/ }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: "cancelled" })),
    );
  });

  it("after a 409 stale_item, offers to load the latest version instead of overwriting", async () => {
    const api = makeApi(true);
    (api.updateRewardItem as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 409,
        error: "conflict",
        code: "stale_item",
        message: "This item changed since you opened it.",
      }),
    );
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      reward_items: [{ ...hat, stock_qty: 7, updated_at: "2026-12-10T05:00:00.123456Z" }, raffle],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      can_manage: true,
    });
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
    await waitFor(() =>
      expect((screen.getByLabelText("In stock") as HTMLInputElement).value).toBe("7"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({
          stock_qty: 7,
          expected_updated_at: "2026-12-10T05:00:00.123456Z",
        }),
      ),
    );
  });

  it("won't switch editors while Load latest version is out", async () => {
    const api = makeApi(true);
    (api.updateRewardItem as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 409,
        error: "conflict",
        code: "stale_item",
        message: "This item changed.",
      }),
    );
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    let finish: (v: unknown) => void = () => {};
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise((r) => (finish = r)),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
    await waitFor(() =>
      expect(
        within(items)
          .getAllByRole("button", { name: /Edit/ })
          .every((b) => (b as HTMLButtonElement).disabled),
      ).toBe(true),
    );
    finish({
      reward_items: [hat, raffle],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      can_manage: true,
    });
  });

  it("locks the editor fields while a save is out", async () => {
    const api = makeApi(true);
    let finish: (v: unknown) => void = () => {};
    (api.updateRewardItem as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((r) => (finish = r)),
    );
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(screen.getByLabelText("Name").matches(":disabled")).toBe(true));
    finish({ reward_item: hat });
  });

  it("shows an item's current brand even when it's no longer eligible", async () => {
    const api = makeApi(true);
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      reward_items: [
        { ...hat, brand_id: 44, brand: { id: 44, name: "Retired Lager", slug: "retired-lager" } },
      ],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      can_manage: true,
    });
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    fireEvent.click(await within(items).findByRole("button", { name: /Edit/ }));
    const brand = screen.getByLabelText("Brand (optional)") as HTMLSelectElement;
    expect(brand.value).toBe("44");
    expect(Array.from(brand.options).map((o) => o.textContent)).toEqual([
      "No brand",
      "Retired Lager (no longer eligible)",
    ]);
    fireEvent.change(brand, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ brand_id: null }),
      ),
    );
  });

  it("asks before deleting an item", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getByRole("button", { name: "Delete Synthetic Hat" }));
    expect(api.deleteRewardItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Delete for good/ }));
    await waitFor(() => expect(api.deleteRewardItem).toHaveBeenCalledWith(1));
  });

  it("rejects overlap, preserves the remaining row and limits the editor to twelve times", async () => {
    const api = makeApi(true);
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic Store" }));
    const form = within(screen.getByTestId("pickup-store-editor"));
    const add = () => fireEvent.click(form.getByRole("button", { name: "Add another time" }));
    add();
    const second = form.getByRole("group", { name: "Pickup time 2" });
    fireEvent.change(within(second).getByLabelText("Start"), { target: { value: "11:00" } });
    fireEvent.change(within(second).getByLabelText("End"), { target: { value: "13:00" } });
    fireEvent.click(form.getByRole("button", { name: "Save store" }));
    expect(await screen.findByText("Pickup times can’t overlap.")).toBeTruthy();
    expect(api.updatePickupStore).not.toHaveBeenCalled();
    fireEvent.click(form.getByRole("button", { name: "Remove time 1" }));
    expect(form.getByRole("group", { name: "Pickup time 1" })).toBe(second);
    expect((form.getByLabelText("Start") as HTMLInputElement).value).toBe("11:00");
    for (let i = 1; i < 12; i++) add();
    expect(form.getAllByRole("group", { name: /^Pickup time \d+$/ })).toHaveLength(12);
    expect(form.queryByRole("button", { name: "Add another time" })).toBeNull();
    fireEvent.click(form.getByRole("button", { name: "Remove time 12" }));
    expect(form.getByRole("button", { name: "Add another time" })).toBeTruthy();
  });

  it("sends only the store fields that changed, and deletes an unused store after confirming", async () => {
    const api = makeApi(true);
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    const stores = await screen.findByTestId("pickup-stores-panel");
    fireEvent.click(await within(stores).findByRole("button", { name: "Edit Synthetic Store" }));
    // Staff never type the web address: there's no slug field.
    expect(within(stores).queryByLabelText(/slug|web address/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "14:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save store" }));
    expect(screen.getByText(/later end/)).toBeTruthy();
    expect(api.updatePickupStore).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "16:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save store" }));
    await waitFor(() =>
      expect(api.updatePickupStore).toHaveBeenCalledWith(5, {
        pickup_slots: [{ start: "14:00", end: "16:00" }],
      }),
    );

    (api.deletePickupStore as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "pickup_store_in_use",
        message:
          "This store has pickups or counter staff, so it can't be deleted. Hide it instead.",
      }),
    );
    fireEvent.click(await within(stores).findByRole("button", { name: "Delete Synthetic Store" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete store" }));
    expect(await within(stores).findByText(/Hide it instead/)).toBeTruthy();
    fireEvent.click(within(stores).getByRole("button", { name: "Delete Synthetic Store" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete store" }));
    await waitFor(() => expect(api.deletePickupStore).toHaveBeenCalledTimes(2));
  });

  it("shows each store's waiting pickups and counter staff, and offers Hide, not Delete, once in use", async () => {
    const api = makeApi(true);
    (api.listPickupStores as ReturnType<typeof vi.fn>).mockResolvedValue({
      pickup_stores: [{ ...store, waiting_pickups: 3, staff_count: 2, in_use: true }],
      can_manage: true,
    });
    (api.updatePickupStore as ReturnType<typeof vi.fn>).mockResolvedValue({
      pickup_store: { ...store, active: false },
    });
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    const stores = await screen.findByTestId("pickup-stores-panel");
    const row = await within(stores).findByTestId("pickup-store-row");
    expect(row.textContent).toContain("3 pickups waiting");
    expect(row.textContent).toContain("2 counter staff members");
    expect(within(row).queryByRole("button", { name: "Delete Synthetic Store" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Hide Synthetic Store" }));
    await waitFor(() => expect(api.updatePickupStore).toHaveBeenCalledWith(5, { active: false }));
  });

  it("closes a store's editor once that store is deleted", async () => {
    const api = makeApi(true);
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    const stores = await screen.findByTestId("pickup-stores-panel");
    fireEvent.click(await within(stores).findByRole("button", { name: "Edit Synthetic Store" }));
    expect(within(stores).getByTestId("pickup-store-editor")).toBeTruthy();
    fireEvent.click(within(stores).getByRole("button", { name: "Delete Synthetic Store" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete store" }));
    await within(stores).findByText("Deleted Synthetic Store.");
    expect(within(stores).queryByTestId("pickup-store-editor")).toBeNull();
  });

  it("asks before leaving a store with unsaved changes", async () => {
    const api = makeApi(true);
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickup stores" }));
    const stores = await screen.findByTestId("pickup-stores-panel");
    fireEvent.click(await within(stores).findByRole("button", { name: "Edit Synthetic Store" }));
    fireEvent.change(screen.getByLabelText("Village"), { target: { value: "Yigo" } });
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    expect(await screen.findByText("Leave without saving?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Village") as HTMLInputElement).value).toBe("Yigo");
  });

  it("allows one pickup cancellation at a time, and drops a refunded row even if the reload fails", async () => {
    const second = { ...pending, id: 10, confirmation_code: "CG-DEF234" };
    const server = pickupsServer([pending, second], true);
    const api = {
      ...makeApi(true),
      listRewardRedemptions: server.list,
    } as unknown as AdminApiClient;
    let finish: (v: unknown) => void = () => {};
    (api as unknown as { cancelRewardRedemption: unknown }).cancelRewardRedemption = vi.fn(
      () => new Promise((r) => (finish = r)),
    );
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const pickups = await screen.findByTestId("reward-redemptions-panel");
    await within(pickups).findByText(/CG-DEF234/);
    fireEvent.click(within(pickups).getByRole("button", { name: "Cancel pickup CG-ABC234" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel and refund" }));
    const others = within(pickups).getAllByRole("button", { name: /Cancel pickup/ });
    expect(others.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);

    server.list.mockRejectedValueOnce(new Error("down"));
    finish({ reward_redemption: { ...pending, status: "cancelled" } });
    await waitFor(() => expect(within(pickups).queryByText(/CG-ABC234/)).toBeNull());
    expect(within(pickups).getByText(/CG-DEF234/)).toBeTruthy();
  });

  it("never shows one filter's rows (or their Cancel) under another filter", async () => {
    const api = makeApi(true);
    renderView(api, true);
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const pickups = await screen.findByTestId("reward-redemptions-panel");
    await within(pickups).findByText(/CG-ABC234/);
    (api.listRewardRedemptions as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("down"),
    );
    fireEvent.click(within(pickups).getByRole("button", { name: /^Picked up/ }));
    await within(pickups).findByRole("alert");
    expect(within(pickups).queryByText(/CG-ABC234/)).toBeNull();
    expect(within(pickups).queryByRole("button", { name: /Cancel pickup/ })).toBeNull();
  });

  it("shows what members did with each item, and opens Pickups filtered to it (slice R5)", async () => {
    const api = makeApi(true);
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      reward_items: [
        { ...hat, activity: { redeemed: 12, waiting: 3, picked_up: 9, entries: 0, entrants: 0 } },
        {
          ...raffle,
          draw_at: "2026-12-20T09:00:00Z",
          activity: { redeemed: 0, waiting: 0, picked_up: 0, entries: 148, entrants: 40 },
        },
      ],
      eligible_brands: [],
      categories: CATEGORIES,
      raffle_notice: NOTICE,
      can_manage: true,
    });
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    const lines = await within(items).findAllByTestId("reward-item-activity");
    expect(lines.map((l) => l.textContent)).toEqual([
      "12 redeemed · 3 waiting for pickup",
      "Draw Dec 20 · 148 entries · 40 members",
    ]);
    fireEvent.click(within(items).getByRole("button", { name: "See who got Synthetic Hat" }));
    await screen.findByTestId("reward-redemptions-panel");
    await waitFor(() =>
      expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ item_id: 1, status: undefined }),
      ),
    );
    expect(screen.getByRole("button", { name: "To send to stores" })).toBeTruthy();
  });

  it("uses plain section buttons, not an ARIA tablist", async () => {
    renderView(makeApi(false), false);
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Items" }).getAttribute("aria-pressed")).toBe("true");
    // UI-01: one row that scrolls sideways, never wraps.
    const row = screen.getByRole("group", { name: "Rewards shop sections" });
    expect(row.getAttribute("data-scroll-row")).toBe("true");
    expect(row.className).toContain("flex-nowrap");
  });

  it("hides the catalog tabs from staff who only hold current.redemptions", async () => {
    render(
      <RewardsShopView
        api={makeApi(false)}
        canViewCatalog={false}
        canManageCatalog={false}
        canViewRedemptions
        canManageRedemptions={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Items" })).toBeNull();
    expect(await screen.findByTestId("reward-redemptions-panel")).toBeTruthy();
  });

  it("opens on Pickups, filtered to one pickup in any status, from a member's page (slice M1)", async () => {
    const api = makeApi(true);
    render(
      <RewardsShopView
        api={api}
        canViewCatalog
        canManageCatalog
        canViewRedemptions
        canManageRedemptions
        openPickupCode="CG-HAT234"
      />,
    );
    expect(await screen.findByTestId("reward-redemptions-panel")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pickups" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await waitFor(() =>
      expect(api.listRewardRedemptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "CG-HAT234", status: undefined }),
      ),
    );
  });
});

describe("Rewards item photo (slice M3)", () => {
  it("chooses the photo from the Rewards item slot, replacing an older typed photo file", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    // No typed storage path any more; an older item says what it still uses.
    expect(screen.queryByText(/Photo path/)).toBeNull();
    const legacy = screen.getByTestId("reward-item-legacy-photo").textContent;
    expect(legacy).toContain(
      "This item still uses an older photo. Choosing a new photo replaces it.",
    );
    expect(legacy).not.toContain("merch/hat.webp");

    const field = screen.getByTestId("reward-item-photo");
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    const dialog = await screen.findByTestId("photo-picker-dialog");
    const grid = await within(dialog).findByTestId("photo-picker-grid");
    expect(api.getPhotoPicker).toHaveBeenCalledWith(
      expect.objectContaining({ slot: "reward_item" }),
    );
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic cap on a table/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(screen.queryByTestId("reward-item-legacy-photo")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ media_id: 81, image_path: null }),
      ),
    );
  });

  it("keeps an older typed photo file when no photo is chosen", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ media_id: null, image_path: "merch/hat.webp" }),
      ),
    );
  });
});

describe("Rewards item photo: choose, then remove (CodeRabbit)", () => {
  it("leaves the item with no photo at all, never the older typed file", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    const field = screen.getByTestId("reward-item-photo");
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    const grid = await screen.findByTestId("photo-picker-grid");
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic cap on a table/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    fireEvent.click(within(field).getByRole("button", { name: /Remove/ }));
    expect(screen.queryByTestId("reward-item-legacy-photo")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ media_id: null, image_path: null }),
      ),
    );
  });
});

describe("How members will see it (slice R1a)", () => {
  async function editHat(api: AdminApiClient) {
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[0]!);
    return screen.getByTestId("reward-item-preview");
  }

  it("draws the member app's tile and sheet from the unsaved form, live", async () => {
    const preview = await editHat(makeApi(true));
    const tile = within(preview).getByTestId("reward-item-preview-tile");
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    // The same markup Current Guam renders: a tile and the top of the item sheet.
    expect(tile.className).toBe("tile out");
    expect(tile.textContent).toContain("Synthetic Hat");
    expect(tile.textContent).toContain("80 pts");
    expect(tile.textContent).toContain("Out of stock");
    // A picture of the member screen, hidden from screen readers (the form says it all).
    expect(
      within(sheet).getByRole("heading", { name: "Synthetic Hat", hidden: true }),
    ).toBeTruthy();
    // One store members can book (bookable_store_count in the list).
    await waitFor(() => expect(sheet.textContent).toContain("Pick it up at one of 1 stores"));

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Synthetic Trucker Cap" },
    });
    fireEvent.change(screen.getByLabelText(/^Points/), { target: { value: "95" } });
    fireEvent.change(screen.getByLabelText("In stock"), { target: { value: "3" } });
    expect(tile.textContent).toContain("Synthetic Trucker Cap");
    expect(tile.textContent).toContain("95 pts");
    expect(tile.className).toBe("tile");
    expect(
      within(sheet).getByRole("heading", { name: "Synthetic Trucker Cap", hidden: true }),
    ).toBeTruthy();
    expect(within(sheet).getByTestId("item-low-stock").textContent).toBe("Only 3 left");

    fireEvent.click(screen.getByLabelText("New this week"));
    expect(tile.textContent).toContain("New");
    expect(sheet.textContent).toContain("New this week");
  });

  it("never shows a stock line for a half-typed or zero stock", async () => {
    const preview = await editHat(makeApi(true));
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    for (const value of ["-", "1e", "0", "-3", "2.5"]) {
      fireEvent.change(screen.getByLabelText("In stock"), { target: { value } });
      expect(within(sheet).queryByTestId("item-low-stock")).toBeNull();
      expect(sheet.textContent).not.toContain("NaN");
    }
  });

  it("shows a prize drawing per entry with its demo notice, and the chosen photo", async () => {
    const api = makeApi(true);
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Hat");
    fireEvent.click(within(items).getByRole("button", { name: "Add prize drawing" }));
    const preview = screen.getByTestId("reward-item-preview");
    fireEvent.change(screen.getByLabelText("Points per entry"), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Draw date"), { target: { value: "2026-12-19" } });
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    expect(within(preview).getByTestId("reward-item-preview-tile").textContent).toContain(
      "80 pts an entry",
    );
    expect(sheet.textContent).toContain("Prize drawing · drawn Sat, Dec 19");
    expect(sheet.textContent).toContain(NOTICE);
    expect(sheet.textContent?.toLowerCase()).not.toContain("raffle");

    const field = screen.getByTestId("reward-item-photo");
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    const grid = await within(await screen.findByTestId("photo-picker-dialog")).findByTestId(
      "photo-picker-grid",
    );
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic cap on a table/ }));
    await waitFor(() =>
      expect(sheet.querySelector("img")?.getAttribute("src")).toBe(
        "https://media.example.test/81-medium.webp",
      ),
    );
    // Nothing was saved by previewing.
    expect(api.updateRewardItem).not.toHaveBeenCalled();
  });

  it("shows an older path-only photo where Current Guam shows it from, until it's removed", async () => {
    const preview = await editHat(makeApi(true));
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    // The hat fixture has image_path "merch/hat.webp" and no chosen photo (media_id null).
    expect(sheet.querySelector("img")?.getAttribute("src")).toBe(
      "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com/poc-v1/current-guam/merch/hat.webp",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove the older photo" }));
    expect(sheet.querySelector("img")).toBeNull();
    expect(within(sheet).getByTestId("item-photo-placeholder")).toBeTruthy();
  });

  it("says when the store count is unknown, and Check again asks again", async () => {
    const api = makeApi(true);
    const ok = await (api.listRewardItems as Mock)();
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...ok,
      bookable_store_count: undefined,
    });
    const preview = await editHat(api);
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    expect(sheet.textContent).toContain("Pick it up at a store. Bring a valid 21+ photo ID");
    expect(sheet.textContent).not.toContain("Pickup isn’t available");
    const calls = (api.listRewardItems as ReturnType<typeof vi.fn>).mock.calls.length;
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...ok,
      bookable_store_count: 0,
    });
    fireEvent.click(within(preview).getByRole("button", { name: "Check again" }));
    await waitFor(() =>
      expect((api.listRewardItems as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls + 1),
    );
    // A confirmed zero is a different sentence from "unknown".
    await waitFor(() => expect(sheet.textContent).toContain("Pickup isn’t available right now."));
    expect(within(preview).queryByTestId("reward-item-preview-stores-unknown")).toBeNull();
  });

  it("drops a drawing's demo notice on the live site once it has rules and free entry", async () => {
    const api = makeApi(true);
    const ok = await (api.listRewardItems as Mock)();
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...ok,
      platform_mode: "production",
    });
    renderView(api, true);
    const items = await screen.findByTestId("reward-items-panel");
    await within(items).findByText("Synthetic Canopy");
    fireEvent.click(within(items).getAllByRole("button", { name: /Edit/ })[1]!);
    const sheet = screen.getByTestId("reward-item-preview-sheet");
    expect(sheet.textContent).toContain(NOTICE);
    fireEvent.change(screen.getByLabelText("Official rules link (https)"), {
      target: { value: "https://example.test/rules" },
    });
    expect(sheet.textContent).toContain(NOTICE);
    fireEvent.change(screen.getByLabelText("Free mail-in entry instructions"), {
      target: { value: "Mail a card." },
    });
    expect(sheet.textContent).not.toContain(NOTICE);
  });

  it("resets the preview's photo to the latest version after a 409", async () => {
    const api = makeApi(true);
    (api.updateRewardItem as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 409,
        error: "conflict",
        code: "stale_item",
        message: "Changed.",
      }),
    );
    const preview = await editHat(api);
    const field = screen.getByTestId("reward-item-photo");
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    const grid = await within(await screen.findByTestId("photo-picker-dialog")).findByTestId(
      "photo-picker-grid",
    );
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic cap on a table/ }));
    const sheet = within(preview).getByTestId("reward-item-preview-sheet");
    await waitFor(() =>
      expect(sheet.querySelector("img")?.getAttribute("src")).toContain("81-medium"),
    );
    const ok = await (api.listRewardItems as Mock)();
    (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...ok,
      reward_items: [
        {
          ...hat,
          media_id: 82,
          image_path: null,
          image_framed: true,
          image: {
            path: null,
            url: "https://media.example.test/82.webp",
            alt: "Saved",
            framed: true,
          },
        },
        raffle,
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
    await waitFor(() =>
      expect(sheet.querySelector("img")?.getAttribute("src")).toBe(
        "https://media.example.test/82.webp",
      ),
    );
    expect(sheet.querySelector(".p-mat")?.className).toBe("p-mat fr");
  });
});
