// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { recordPages } from "../lib/siteLinks";
import type { AdminRewardItem, AdminRewardItemsResponse } from "../types/admin";
import { fakeGetPhotoPicker, pickerOption } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";
import { RewardItemsPanel } from "./RewardItemsPanel";
import { RewardsShopView } from "./RewardsShopView";

afterEach(() => {
  cleanup();
  while (scrollLockCount() > 0) unlockScroll();
});

const BASE: AdminRewardItem = {
  id: 1,
  slug: "synthetic-cap",
  title: "Synthetic Cap",
  short_name: "cap",
  description: "A soft cap.",
  kind: "merch",
  category: "hats",
  also_in: [],
  category_id: 1,
  also_in_ids: [],
  brand_id: null,
  brand: null,
  points_cost: 80,
  sizes: [],
  stock_qty: 12,
  out_of_stock: false,
  per_member_limit: null,
  draw_at: null,
  official_rules_url: null,
  sase_amoe_instructions: null,
  entries_open: null,
  is_new: false,
  on_ladder: false,
  image_path: null,
  image_alt: null,
  media_id: null,
  image_framed: false,
  image: { path: null, url: null, alt: "Synthetic Cap", framed: false },
  position: 10,
  active: true,
  is_sample: false,
  raffle_notice: null,
  prize_content_attested: true,
  publicly_visible: true,
  updated_at: "2026-12-10T00:00:00Z",
};

const ITEMS: AdminRewardItem[] = [
  BASE,
  {
    ...BASE,
    id: 2,
    slug: "synthetic-tee",
    title: "Synthetic Holiday Tee",
    short_name: "tee",
    category: "shirts",
    category_id: 2,
    also_in: ["holiday"],
    also_in_ids: [4],
    stock_qty: 3,
    image: { path: null, url: "https://media.example.test/tee.webp", alt: "Tee", framed: true },
    image_framed: true,
  },
  {
    ...BASE,
    id: 3,
    slug: "synthetic-towel",
    title: "Synthetic Towel",
    short_name: "towel",
    category: "outdoor",
    category_id: 3,
    stock_qty: 0,
    out_of_stock: true,
    active: false,
    publicly_visible: false,
  },
  {
    ...BASE,
    id: 4,
    slug: "synthetic-canopy",
    title: "Synthetic Canopy",
    short_name: "canopy",
    kind: "raffle",
    category: "raffle",
    category_id: 5,
    stock_qty: 1,
    draw_at: "2027-01-20T09:00:00Z",
    raffle_notice: "Synthetic demo notice",
  },
];

const CATEGORIES: AdminRewardItemsResponse["categories"] = [
  { id: 1, slug: "hats", name: "Hats", active: true, system: false },
  { id: 2, slug: "shirts", name: "Shirts", active: true, system: false },
  { id: 3, slug: "outdoor", name: "Outdoor", active: true, system: false },
  { id: 4, slug: "holiday", name: "Holiday", active: true, system: false },
  { id: 5, slug: "raffle", name: "Prize drawings", active: true, system: true },
];

function response(overrides: Partial<AdminRewardItemsResponse> = {}): AdminRewardItemsResponse {
  return {
    reward_items: ITEMS,
    eligible_brands: [],
    categories: CATEGORIES,
    raffle_notice: "Synthetic demo notice",
    low_stock_at: 5,
    description_max: 300,
    prize_attestation_text:
      "This prize is not an alcoholic beverage, a voucher for alcohol, or a tobacco or nicotine product.",
    prize_check_required: false,
    can_manage: true,
    ...overrides,
  };
}

function makeApi(overrides: Partial<AdminRewardItemsResponse> = {}) {
  return {
    listRewardItems: vi.fn().mockResolvedValue(response(overrides)),
    createRewardItem: vi.fn().mockResolvedValue({ reward_item: BASE }),
    updateRewardItem: vi.fn().mockResolvedValue({ reward_item: BASE }),
    deleteRewardItem: vi.fn(),
    restockRewardItem: vi.fn(async (id: number, change: number) => {
      const item = ITEMS.find((i) => i.id === id)!;
      return {
        reward_item: { ...item, stock_qty: item.stock_qty + change },
        change,
        stock_before: item.stock_qty,
      };
    }),
    listPickupStores: vi.fn().mockResolvedValue({ pickup_stores: [], can_manage: true }),
    listRewardRedemptions: vi.fn().mockResolvedValue({ reward_redemptions: [], can_manage: true }),
    getPhotoPicker: fakeGetPhotoPicker([pickerOption(81, { alt_text: "Synthetic cap photo" })]),
  } as unknown as AdminApiClient;
}

async function renderPanel(api = makeApi()) {
  render(<RewardItemsPanel api={api} canManage />);
  await screen.findByText("Synthetic Cap");
  return api;
}

const rows = () => screen.getAllByTestId("reward-item-row");

/** Slice R6: every restock says why. */
function pickReason(form: HTMLElement, reason = "shipment_received") {
  fireEvent.change(within(form).getByLabelText("Why?"), { target: { value: reason } });
}
const rowFor = (title: string) => rows().find((r) => r.textContent?.includes(title))!;

describe("Rewards item list (slice R1a)", () => {
  it("shows a photo, stock with the low-stock highlight, and shown or hidden for each item", async () => {
    await renderPanel();
    expect(rows()).toHaveLength(4);
    const tee = rowFor("Synthetic Holiday Tee");
    expect(tee.getAttribute("data-low-stock")).toBe("true");
    expect(within(tee).getByText("Running low")).toBeTruthy();
    expect(tee.querySelector("img")?.getAttribute("src")).toBe(
      "https://media.example.test/tee.webp",
    );
    expect(rowFor("Synthetic Cap").getAttribute("data-low-stock")).toBeNull();
    const towel = rowFor("Synthetic Towel");
    expect(within(towel).getByText("Out of stock")).toBeTruthy();
    expect(within(towel).getByText("Hidden")).toBeTruthy();
    // Prize drawings: per entry, "prizes", and the demo notice.
    const canopy = rowFor("Synthetic Canopy");
    expect(canopy.textContent).toContain("Prize drawings · 80 pts an entry · 1 prize");
    expect(canopy.textContent).toContain("Synthetic demo notice");
  });

  it("says who asked to be told when it's back in stock, and who was told", async () => {
    const towel = ITEMS.find((i) => i.title === "Synthetic Towel")!;
    const cap = ITEMS.find((i) => i.title === "Synthetic Cap")!;
    await renderPanel(
      makeApi({
        reward_items: ITEMS.map((item) =>
          item.id === towel.id
            ? { ...item, notify_me: { waiting: 4, told: 0, emailed: 0 } }
            : item.id === cap.id
              ? { ...item, notify_me: { waiting: 0, told: 2, emailed: 1 } }
              : { ...item, notify_me: { waiting: 0, told: 0, emailed: 0 } },
        ),
      }),
    );
    expect(within(rowFor("Synthetic Towel")).getByTestId("reward-item-notify-me").textContent).toBe(
      "4 people asked to be told when it's back in stock",
    );
    expect(within(rowFor("Synthetic Cap")).getByTestId("reward-item-notify-me").textContent).toBe(
      "Told 2 people so far (1 also by email)",
    );
    expect(within(rowFor("Synthetic Canopy")).queryByTestId("reward-item-notify-me")).toBeNull();
  });

  it("searches and filters by category, type, stock and shown or hidden", async () => {
    await renderPanel();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "towel" } });
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Synthetic Towel")]);
    expect(screen.getByTestId("reward-item-count").textContent).toBe("Showing 1 of 4 items");
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]!);
    expect(rows()).toHaveLength(4);

    // An extra category counts: the tee also shows under Holiday.
    fireEvent.change(screen.getByLabelText("Category to show"), { target: { value: "4" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain("Synthetic Holiday Tee");
    fireEvent.change(screen.getByLabelText("Category to show"), { target: { value: "all" } });

    fireEvent.change(screen.getByLabelText("Type to show"), { target: { value: "raffle" } });
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Synthetic Canopy")]);
    fireEvent.change(screen.getByLabelText("Type to show"), { target: { value: "all" } });

    // "Running low" matches the Overview: shown merch at 5 or fewer (the hidden towel isn't).
    fireEvent.change(screen.getByLabelText("Stock to show"), { target: { value: "low" } });
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining("Synthetic Holiday Tee"),
    ]);
    fireEvent.change(screen.getByLabelText("Stock to show"), { target: { value: "out" } });
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Synthetic Towel")]);
    fireEvent.change(screen.getByLabelText("Stock to show"), { target: { value: "all" } });

    fireEvent.change(screen.getByLabelText("Shown or hidden"), { target: { value: "hidden" } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Shown or hidden"), { target: { value: "shown" } });
    expect(rows()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "nothing like this" } });
    expect(screen.getByText("No items match. Try fewer filters.")).toBeTruthy();
  });

  it("links each shown item to its shop category, and hidden ones nowhere", () => {
    // The row's "See it on the website" link (OpenOnSite) opens this page; e2e checks the link.
    expect(recordPages.rewardItem(ITEMS[1]!)).toEqual({
      site: "current",
      path: "/rewards/shop/shirts",
    });
    expect(recordPages.rewardItem(ITEMS[2]!)).toBeNull();
  });

  it("restocks by a relative amount and says what the stock is now", async () => {
    const api = await renderPanel();
    const tee = rowFor("Synthetic Holiday Tee");
    fireEvent.click(within(tee).getByRole("button", { name: "Restock Synthetic Holiday Tee" }));
    const form = within(tee).getByTestId("restock-form");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "10" } });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await waitFor(() =>
      expect(api.restockRewardItem).toHaveBeenCalledWith(2, 10, expect.any(String), {
        reason: "shipment_received",
        note: undefined,
      }),
    );
    expect(
      await within(rowFor("Synthetic Holiday Tee")).findByText("Added 10. Now 13 in stock."),
    ).toBeTruthy();
    expect(rowFor("Synthetic Holiday Tee").getAttribute("data-low-stock")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const capForm = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    fireEvent.click(within(capForm).getByRole("radio", { name: "Take away" }));
    fireEvent.change(within(capForm).getByLabelText("How many to take away"), {
      target: { value: "2" },
    });
    pickReason(capForm);
    fireEvent.click(within(capForm).getByRole("button", { name: "Update stock" }));
    await waitFor(() =>
      expect(api.restockRewardItem).toHaveBeenCalledWith(1, -2, expect.any(String), {
        reason: "shipment_received",
        note: undefined,
      }),
    );
  });

  it("shows the API's plain refusal when a restock would go below zero, and checks the number first", async () => {
    const api = makeApi();
    (api.restockRewardItem as ReturnType<typeof vi.fn>).mockRejectedValue(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "stock_below_zero",
        message: "There are only 3 in stock, so you can take away at most 3.",
      }),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Holiday Tee" }));
    const form = within(rowFor("Synthetic Holiday Tee")).getByTestId("restock-form");
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    expect(within(form).getByText("Enter a whole number from 1 to 10,000.")).toBeTruthy();
    expect(api.restockRewardItem).not.toHaveBeenCalled();

    fireEvent.click(within(form).getByRole("radio", { name: "Take away" }));
    fireEvent.change(within(form).getByLabelText("How many to take away"), {
      target: { value: "5" },
    });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    expect(
      await within(form).findByText("There are only 3 in stock, so you can take away at most 3."),
    ).toBeTruthy();
  });
});

describe("Rewards item editor (slice R1a)", () => {
  it("writes a plain description with a character count and refuses HTML in plain words", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    expect(screen.getByTestId("description-count").textContent).toBe("11 of 300 characters");
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Soft cap <b>now</b>." },
    });
    expect(screen.getByTestId("description-count").textContent).toBe("20 of 300 characters");
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(
      await screen.findByText("Use plain words only. Take out anything between < and >."),
    ).toBeTruthy();
    expect(screen.getByTestId("item-form-errors").textContent).toBe(
      "One thing needs fixing above.",
    );
    expect(api.updateRewardItem).not.toHaveBeenCalled();

    // Fixing it clears the message at once.
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Soft cap." } });
    expect(screen.queryByText(/Take out anything between/)).toBeNull();
  });

  it("checks names, numbers and sizes in plain words before saving", async () => {
    const api = await renderPanel(
      makeApi({
        // An older item saved with a size the chips would never add.
        reward_items: [{ ...BASE, sizes: ["S", "Extra extra large"] }, ...ITEMS.slice(1)],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " " } });
    fireEvent.change(screen.getByLabelText(/^Points/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(/^In stock/), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(await screen.findByText("Give the item a name.")).toBeTruthy();
    expect(screen.getByText("Points must be a whole number from 1 to 100,000.")).toBeTruthy();
    expect(screen.getByText("Stock must be a whole number, 0 or more.")).toBeTruthy();
    expect(screen.getByText("An item can have up to 8 short sizes, like S, M and L.")).toBeTruthy();
    expect(screen.getByTestId("item-form-errors").textContent).toBe("4 things need fixing above.");
    expect(api.updateRewardItem).not.toHaveBeenCalled();
  });

  it("sends the framed photo choice, extra categories and the prize check", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.click(screen.getByTestId("reward-item-framed"));
    const alsoIn = screen.getByTestId("also-in");
    // The main category isn't offered again.
    expect(within(alsoIn).queryByLabelText("Hats")).toBeNull();
    fireEvent.click(within(alsoIn).getByLabelText("Holiday"));
    fireEvent.click(screen.getByTestId("reward-item-attested"));
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          image_framed: true,
          category_id: 1,
          also_in_ids: [4],
          prize_content_attested: false,
          expected_updated_at: BASE.updated_at,
        }),
      ),
    );
  });

  it("asks for the prize check where the live site needs it", async () => {
    const api = makeApi({ prize_check_required: true });
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.click(screen.getByTestId("reward-item-attested"));
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(
      await screen.findByText("Tick this box before the item can show in the shop."),
    ).toBeTruthy();
    expect(api.updateRewardItem).not.toHaveBeenCalled();
  });

  it("keeps the web address under More settings, filled in from a new item's name", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Add merch item" }));
    const more = screen.getByTestId("item-more") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetic Cap" } });
    fireEvent.change(screen.getByLabelText("Short name"), { target: { value: "cap" } });
    // "synthetic-cap" is taken, so the next free address is suggested.
    expect((screen.getByLabelText("Web address") as HTMLInputElement).value).toBe(
      "synthetic-cap-2",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.createRewardItem).toHaveBeenCalledWith(
        expect.objectContaining({ slug: "synthetic-cap-2", title: "Synthetic Cap" }),
      ),
    );
  });

  it("asks before dropping unsaved changes, and doesn't ask when nothing changed", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save item" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed Cap" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Renamed Cap");

    // Opening another item asks too, then opens it.
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Towel" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Leave without saving",
      }),
    );
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Synthetic Towel");
  });

  it("asks before the browser leaves with unsaved changes", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed Cap" } });
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it("asks before switching to another Rewards shop tab with unsaved changes", async () => {
    render(
      <RewardsShopView
        api={makeApi()}
        canViewCatalog
        canManageCatalog
        canViewRedemptions
        canManageRedemptions
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed Cap" } });
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByTestId("reward-items-panel")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pickups" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Leave without saving",
      }),
    );
    expect(await screen.findByTestId("reward-redemptions-panel")).toBeTruthy();
  });

  it.each([10, null])("uses the catalog rate in both previews (%s)", async (rate) => {
    await renderPanel(makeApi({ points_per_pack: rate }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const preview = screen.getByTestId("reward-item-preview");
    expect(preview.querySelectorAll(".price-packs")).toHaveLength(rate ? 2 : 0);
  });

  it("uses the unsaved category to identify shirt cutouts in both member previews", async () => {
    const tee = { ...ITEMS[1]!, media_id: 81 };
    await renderPanel(makeApi({ reward_items: [BASE, tee] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Holiday Tee" }));
    const preview = screen.getByTestId("reward-item-preview");
    expect(preview.querySelector(".tile-ph.fr img.shirt-cutout")).not.toBeNull();
    expect(preview.querySelector(".p-mat.fr img.shirt-cutout")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "1" } });
    expect(preview.querySelectorAll(".fr img")).toHaveLength(2);
    expect(preview.querySelector("img.shirt-cutout")).toBeNull();
  });

  it("updates the member preview as the framed choice and description change", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Holiday Tee" }));
    const preview = screen.getByTestId("reward-item-preview");
    const tilePhoto = () =>
      within(preview).getByTestId("reward-item-preview-tile").querySelector(".tile-ph")!;
    expect(tilePhoto().className).toBe("tile-ph fr");
    fireEvent.click(screen.getByTestId("reward-item-framed"));
    expect(tilePhoto().className).toBe("tile-ph");
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Bright tee for the holidays." },
    });
    expect(within(preview).getByTestId("reward-item-preview-sheet").textContent).toContain(
      "Bright tee for the holidays.",
    );
  });

  it("checks an older description only once it's changed, so the item can still be hidden", async () => {
    const legacy = { ...BASE, description: "<b>Old</b> text " + "x".repeat(400) };
    const api = makeApi({ reward_items: [legacy] });
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.click(screen.getByLabelText(/^Show in the shop/));
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ active: false }),
      ),
    );
  });

  it("opens More settings by itself when the web address has a problem", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Add merch item" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "!!!" } });
    fireEvent.change(screen.getByLabelText("Short name"), { target: { value: "bang" } });
    expect((screen.getByTestId("item-more") as HTMLDetailsElement).open).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect((screen.getByTestId("item-more") as HTMLDetailsElement).open).toBe(true);
    expect(screen.getByText("Add a web address, or type a name to fill it in.")).toBeTruthy();
    expect(screen.getByTestId("item-form-errors").textContent).toBe(
      "One thing needs fixing above.",
    );
  });

  it("isn't changed by ticking an extra category off and on again", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Holiday Tee" }));
    const alsoIn = screen.getByTestId("also-in");
    fireEvent.click(within(alsoIn).getByLabelText("Outdoor"));
    fireEvent.click(within(alsoIn).getByLabelText("Holiday"));
    fireEvent.click(within(alsoIn).getByLabelText("Holiday"));
    fireEvent.click(within(alsoIn).getByLabelText("Outdoor"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByTestId("reward-item-editor")).toBeNull();
  });

  it("closes the editor when the item it's editing is deleted", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Synthetic Cap" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete for good",
      }),
    );
    await waitFor(() => expect(api.deleteRewardItem).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByTestId("reward-item-editor")).toBeNull());
  });

  it("joins a check box's help and error for screen readers", async () => {
    await renderPanel(makeApi({ prize_check_required: true }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const box = screen.getByTestId("reward-item-attested");
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    const ids = (box.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toHaveLength(2);
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      "Needed before the item can show in the shop.",
      "Tick this box before the item can show in the shop.",
    ]);
  });
});

describe("Quick restock safety (Neon review)", () => {
  it("sends one request for a double tap, and the same key when retrying a lost answer", async () => {
    const api = makeApi();
    const restock = api.restockRewardItem as ReturnType<typeof vi.fn>;
    let fail: (e: unknown) => void = () => {};
    restock.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const form = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "5" } });
    pickReason(form);
    const submit = within(form).getByRole("button", { name: "Update stock" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(restock).toHaveBeenCalledTimes(1);
    const firstKey = restock.mock.calls[0]![2] as string;
    expect(firstKey).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    // The answer is lost (no response): the retry carries the same key, so the API applies it once.
    fail(
      new AdminApiError({
        status: 0,
        error: "network",
        code: "api_unreachable",
        message: "Offline.",
      }),
    );
    await within(form).findByText("Offline.");
    fireEvent.click(submit);
    await waitFor(() => expect(restock).toHaveBeenCalledTimes(2));
    expect(restock.mock.calls[1]![2]).toBe(firstKey);
  });

  it("starts a new key when the amount or Add/Take away changes", async () => {
    const api = makeApi();
    const restock = api.restockRewardItem as ReturnType<typeof vi.fn>;
    restock.mockRejectedValueOnce(
      new AdminApiError({
        status: 0,
        error: "network",
        code: "api_unreachable",
        message: "Offline.",
      }),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const form = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "5" } });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await within(form).findByText("Offline.");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "6" } });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(restock).toHaveBeenCalledTimes(2));
    expect(restock.mock.calls[1]![2]).not.toBe(restock.mock.calls[0]![2]);
  });

  it("words prizes and Take away plainly, and shows the server's stock after a refusal", async () => {
    const api = makeApi();
    (api.restockRewardItem as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "stock_below_zero",
        message: "There are only 2 in stock, so you can take away at most 2.",
        details: { change: ["…"], stock_qty: ["2"] },
      }),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Canopy" }));
    expect(within(rowFor("Synthetic Canopy")).getByTestId("restock-form").textContent).toContain(
      "Now 1 prize.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Holiday Tee" }));
    const form = within(rowFor("Synthetic Holiday Tee")).getByTestId("restock-form");
    fireEvent.click(within(form).getByRole("radio", { name: "Take away" }));
    expect(form.textContent).not.toContain("added");
    expect(form.textContent).toContain("comes off whatever the stock is");
    fireEvent.change(within(form).getByLabelText("How many to take away"), {
      target: { value: "3" },
    });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await waitFor(() =>
      expect(
        within(rowFor("Synthetic Holiday Tee")).getByTestId("reward-item-stock").textContent,
      ).toBe("2 in stock"),
    );
  });

  it("doesn't flag a hidden item as running low, matching the filter and the Overview", async () => {
    const hidden = {
      ...ITEMS[1]!,
      id: 9,
      title: "Synthetic Hidden Tee",
      active: false,
      publicly_visible: false,
    };
    await renderPanel(makeApi({ reward_items: [...ITEMS, hidden] }));
    expect(rowFor("Synthetic Hidden Tee").getAttribute("data-low-stock")).toBeNull();
    fireEvent.change(screen.getByLabelText("Stock to show"), { target: { value: "low" } });
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining("Synthetic Holiday Tee"),
    ]);
  });

  it("reopens More settings on the next Save after staff fold it with the problem still there", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Add merch item" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "!!!" } });
    fireEvent.change(screen.getByLabelText("Short name"), { target: { value: "bang" } });
    const more = screen.getByTestId("item-more") as HTMLDetailsElement;
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(more.open).toBe(true);
    more.open = false;
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(more.open).toBe(true);
  });

  it("starts each item with More settings folded", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    (screen.getByTestId("item-more") as HTMLDetailsElement).open = true;
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Towel" }));
    expect((screen.getByTestId("item-more") as HTMLDetailsElement).open).toBe(false);
  });

  it("refuses a rules link the API wouldn't open (port 0)", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Canopy" }));
    fireEvent.change(screen.getByLabelText("Official rules link (https)"), {
      target: { value: "https://rules.example.test:0/drawing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(screen.getByText("The rules link must start with https://")).toBeTruthy();
  });

  it("shows an older path-only photo in the list and says 1 item", async () => {
    const pathOnly = {
      ...BASE,
      image: { path: "merch/cap.webp", url: null, alt: "Cap", framed: false },
    };
    await renderPanel(makeApi({ reward_items: [pathOnly] }));
    expect(rowFor("Synthetic Cap").querySelector("img")?.getAttribute("src")).toBe(
      "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com/poc-v1/current-guam/merch/cap.webp",
    );
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "cap" } });
    expect(screen.getByTestId("reward-item-count").textContent).toBe("Showing 1 of 1 item");
  });

  it("locks Add/Take away and the amount while a restock is out", async () => {
    const api = makeApi();
    (api.restockRewardItem as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const form = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "5" } });
    pickReason(form);
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await waitFor(() =>
      expect(within(form).getByLabelText("How many to add").matches(":disabled")).toBe(true),
    );
    expect(form.querySelector("fieldset")?.disabled).toBe(true);
  });
});

describe("Rewards integrity (slice R6)", () => {
  it("starts a merch item or a prize drawing from its own button, and names the type as plain text", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Add prize drawing" }));
    const type = screen.getByTestId("reward-item-type");
    expect(type.textContent).toContain("Prize drawing");
    expect(type.textContent).toContain("The type can’t change after the item is made.");
    // Never a choice: no Type dropdown, and no category for a drawing.
    expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
    expect(screen.queryByLabelText("Category")).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Synthetic Cooler Drawing" },
    });
    fireEvent.change(screen.getByLabelText("Short name"), { target: { value: "cooler" } });

    // A drawing needs its draw date before it saves.
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(screen.getByText("Pick the day the winners are drawn.")).toBeTruthy();
    expect(api.createRewardItem).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Draw date"), { target: { value: "2027-02-14" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.createRewardItem).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "raffle",
          category_id: null,
          draw_at: "2027-02-14T19:00:00+10:00",
        }),
      ),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Add merch item" }));
    expect(screen.getByTestId("reward-item-type").textContent).toContain("Merch item");
    expect(screen.getByLabelText("Category")).toBeTruthy();
  });

  it("shows a saved item's type as text and sends it back unchanged", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Canopy" }));
    expect(screen.getByTestId("reward-item-type").textContent).toContain("Prize drawing");
    expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed canopy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        4,
        expect.objectContaining({ kind: "raffle", expected_updated_at: "2026-12-10T00:00:00Z" }),
      ),
    );
  });

  it("asks why the stock moves, and needs a note for Other", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const form = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    const why = within(form).getByLabelText("Why?") as HTMLSelectElement;
    expect(Array.from(why.options).map((o) => o.text)).toEqual([
      "Pick a reason",
      "Shipment received",
      "Damaged",
      "Event giveaway",
      "Inventory count fix",
      "Other",
    ]);
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "4" } });
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    expect(within(form).getByText("Pick why the stock is changing.")).toBeTruthy();

    pickReason(form, "other");
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    expect(within(form).getByText("Add a short note to say why.")).toBeTruthy();
    expect(api.restockRewardItem).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: " Found a box " } });
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    await waitFor(() =>
      expect(api.restockRewardItem).toHaveBeenCalledWith(1, 4, expect.any(String), {
        reason: "other",
        note: "Found a box",
      }),
    );
  });

  it("keeps an item's turned-off brand as a choice, marked inactive", async () => {
    const brand = {
      id: 7,
      name: "Synthetic Retired Soda",
      slug: "synthetic-retired",
      active: false,
    };
    const withBrand = { ...BASE, brand_id: 7, brand };
    await renderPanel(makeApi({ reward_items: [withBrand], eligible_brands: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const select = screen.getByLabelText("Brand (optional)") as HTMLSelectElement;
    expect(select.value).toBe("7");
    expect(select.selectedOptions[0]?.text).toBe("Synthetic Retired Soda (inactive)");
    // Still there after picking "No brand", so staff can put it back in the same edit.
    fireEvent.change(select, { target: { value: "" } });
    expect(Array.from(select.options).map((o) => o.text)).toContain(
      "Synthetic Retired Soda (inactive)",
    );
    fireEvent.change(select, { target: { value: "7" } });
    expect(select.value).toBe("7");
  });

  it("shows the API's reason and note refusals under their own fields", async () => {
    const api = makeApi();
    (api.restockRewardItem as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "note_too_long",
        message: "Keep the note to 200 characters.",
        details: { note: ["Keep the note to 200 characters."] },
      }),
    );
    await renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Restock Synthetic Cap" }));
    const form = within(rowFor("Synthetic Cap")).getByTestId("restock-form");
    fireEvent.change(within(form).getByLabelText("How many to add"), { target: { value: "2" } });
    pickReason(form, "damaged");
    fireEvent.change(within(form).getByLabelText("Note (optional)"), { target: { value: "x" } });
    fireEvent.click(within(form).getByRole("button", { name: "Update stock" }));
    const noteError = await within(form).findByText("Keep the note to 200 characters.");
    // Under the note field (its description), not the amount's.
    const note = within(form).getByLabelText("Note (optional)");
    expect(note.getAttribute("aria-describedby") ?? "").toContain(noteError.id || "missing-id");
    const amount = within(form).getByLabelText("How many to add");
    expect(amount.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("says what an undated drawing still needs", async () => {
    const undated = { ...ITEMS[3]!, draw_at: null, official_rules_url: "https://example.test/r" };
    await renderPanel(makeApi({ reward_items: [BASE, undated] }));
    expect(within(rowFor("Synthetic Canopy")).getByTestId("drawing-needs").textContent).toBe(
      "Needs a draw date and free mail-in entry before the live site takes entries.",
    );
  });
});

describe("Categories, sizes and brands in the editor (slice C1-Shop)", () => {
  it("offers the shop's own categories, marks hidden ones, and never Prize drawings for merch", async () => {
    await renderPanel(
      makeApi({
        categories: [
          ...CATEGORIES,
          { id: 9, slug: "drinkware", name: "Drinkware", active: false, system: false },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const options = Array.from(
      (screen.getByLabelText(/^Category$/) as HTMLSelectElement).options,
    ).map((o) => o.textContent);
    expect(options).toEqual(["Hats", "Shirts", "Outdoor", "Holiday", "Drinkware (hidden)"]);
    expect(within(screen.getByTestId("also-in")).getByLabelText("Drinkware (hidden)")).toBeTruthy();
  });

  it("starts a new merch item in the first shown category and saves the size chips as a list", async () => {
    const api = await renderPanel(
      makeApi({
        categories: [
          { id: 7, slug: "gone", name: "Gone", active: false, system: false },
          ...CATEGORIES.slice(1),
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add merch item" }));
    expect((screen.getByLabelText(/^Category$/) as HTMLSelectElement).value).toBe("2");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetic Mug" } });
    fireEvent.change(screen.getByLabelText("Short name"), { target: { value: "mug" } });
    const common = within(screen.getByTestId("size-chips-common"));
    fireEvent.click(common.getByRole("button", { name: "L" }));
    fireEvent.click(common.getByRole("button", { name: "M" }));
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.createRewardItem).toHaveBeenCalledWith(
        expect.objectContaining({ category_id: 2, also_in_ids: [], sizes: ["L", "M"] }),
      ),
    );
  });

  it("shows a saved item's sizes as chips, in order, and saves what's left", async () => {
    const api = await renderPanel(
      makeApi({ reward_items: [{ ...BASE, sizes: ["S", "M", "L"] }, ...ITEMS.slice(1)] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    const chosen = screen.getByTestId("size-chips-chosen");
    expect(
      within(chosen)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["S", "M", "L"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove size M" }));
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ sizes: ["S", "L"] }),
      ),
    );
  });

  it("explains the brand and links to Brands only for staff who can add brands", async () => {
    await renderPanel(makeApi({ can_manage_brands: true }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    expect(
      screen.getByText(
        "Only brands Ambros carries. Members don't see it: it keeps tobacco out and groups the item in reports.",
      ),
    ).toBeTruthy();
    const link = screen.getByTestId("manage-brands-link") as HTMLAnchorElement;
    expect(link.textContent).toBe("Manage brands (opens in a new tab)");
    expect(link.getAttribute("href")).toMatch(/\?section=brands$/);
    expect(link.target).toBe("_blank");
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(screen.getByTestId("brands-opened-hint").textContent).toContain(
      "come back here: the list updates by itself",
    );
    cleanup();

    await renderPanel(makeApi({ can_manage_brands: false }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    expect(screen.queryByTestId("manage-brands-link")).toBeNull();
    expect(screen.getByTestId("brand-missing").textContent).toContain(
      "Brand missing? Ask someone who manages Brands to add it.",
    );
    // Anyone can ask for the list again.
    expect(screen.getByRole("button", { name: "Refresh brands" })).toBeTruthy();
  });

  it("reloads the brand list each time staff come back to the tab, at most every few seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const api = await renderPanel(makeApi({ can_manage_brands: true }));
      fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
      const calls = () => (api.listRewardItems as ReturnType<typeof vi.fn>).mock.calls.length;
      const start = calls();
      (api.listRewardItems as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        response({ eligible_brands: [{ id: 44, name: "Synthetic New Brand", slug: "new-brand" }] }),
      );
      fireEvent(document, new Event("visibilitychange"));
      expect(await screen.findByRole("option", { name: "Synthetic New Brand" })).toBeTruthy();
      expect(calls()).toBe(start + 1);
      // A focus right after doesn't ask again; one a few seconds later does.
      fireEvent(window, new Event("focus"));
      expect(calls()).toBe(start + 1);
      vi.setSystemTime(Date.now() + 6000);
      fireEvent(window, new Event("focus"));
      expect(calls()).toBe(start + 2);
      expect(screen.getByTestId("reward-item-editor")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies only the newest brand list when two refreshes cross", async () => {
    const api = await renderPanel(makeApi({ can_manage_brands: true }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    let finishOld: (v: unknown) => void = () => undefined;
    const list = api.listRewardItems as ReturnType<typeof vi.fn>;
    list.mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)));
    list.mockResolvedValueOnce(
      response({ eligible_brands: [{ id: 45, name: "Synthetic Newest Brand", slug: "newest" }] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh brands" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh brands" }));
    expect(await screen.findByRole("option", { name: "Synthetic Newest Brand" })).toBeTruthy();
    finishOld(response({ eligible_brands: [] }));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole("option", { name: "Synthetic Newest Brand" })).toBeTruthy();
  });

  it("adds a typed size on Save, and stops Save when it isn't a size", async () => {
    const api = await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.change(screen.getByLabelText("Another size"), { target: { value: "Size #1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(
      await screen.findByText(/The size you typed isn't added: Use letters, numbers/),
    ).toBeTruthy();
    expect(api.updateRewardItem).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Another size"), { target: { value: "4XL" } });
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() =>
      expect(api.updateRewardItem).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ sizes: ["4XL"] }),
      ),
    );
  });

  it("counts a typed size that isn't added yet as an unsaved change", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic Cap" }));
    fireEvent.change(screen.getByLabelText("Another size"), { target: { value: "4XL" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Leave without saving?")).toBeTruthy();
  });
});
