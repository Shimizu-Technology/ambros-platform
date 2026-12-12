// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrandsView } from "./BrandsView";
import type { AdminApiClient } from "../lib/api";
import type {
  AdminBrand,
  AdminBrandMediaRef,
  AdminBrandCategory,
  AdminBrandsResponse,
  PhotoPickerQuery,
} from "../types/admin";
import { pickerOption, pickerResponse } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

const SAMPLE_CATEGORIES: AdminBrandCategory[] = [
  {
    id: 1,
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Beer division.",
    regulated_category: true,
    sort_order: 10,
    active: true,
  },
  {
    id: 4,
    slug: "non-alcoholic",
    name: "Non-Alcoholic Beverages",
    description: "Refreshment & NA extensions.",
    regulated_category: false,
    sort_order: 40,
    active: true,
  },
  {
    id: 6,
    slug: "tobacco",
    name: "Tobacco (Corporate)",
    description: "Corporate text-only directory.",
    regulated_category: true,
    sort_order: 60,
    active: true,
  },
];

const SAMPLE_BRANDS: AdminBrand[] = [
  {
    id: 10,
    brand_category_id: 4,
    category_slug: "non-alcoholic",
    category_name: "Non-Alcoholic Beverages",
    regulated_category: false,
    slug: "synthetic-na-beer-01",
    name: "Synthetic Lager Zero",
    supplier_name: "Synthetic Brewing",
    brand_family_id: "synthetic-lager",
    summary: "Zero alcohol line extension.",
    tasting_notes: null,
    is_tobacco_corporate_only: false,
    logo_media_asset_id: null,
    logo_media: null,
    hero_media_asset_id: null,
    hero_media: null,
    new_until: "2026-12-31",
    is_new_arrival: true,
    territory_slugs: ["guam-hq"],
    service_market_ids: [],
    external_url: null,
    featured: false,
    sort_order: 10,
    active: true,
    is_sample: true,
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
  },
  {
    id: 11,
    brand_category_id: 1,
    category_slug: "beer",
    category_name: "Beer & Malt Beverages",
    regulated_category: true,
    slug: "synthetic-beer-01",
    name: "Synthetic Island Lager",
    supplier_name: "Synthetic Brewing",
    brand_family_id: "synthetic-lager",
    summary: "Synthetic beer fixture.",
    tasting_notes: null,
    is_tobacco_corporate_only: false,
    logo_media_asset_id: null,
    logo_media: null,
    hero_media_asset_id: null,
    hero_media: null,
    new_until: null,
    is_new_arrival: false,
    territory_slugs: ["guam-hq", "saipan-marpac"],
    service_market_ids: [],
    external_url: null,
    featured: true,
    sort_order: 20,
    active: true,
    is_sample: true,
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
  },
];

const OPEN_LOGO = pickerOption(50, { alt_text: "Synthetic Open Tea Logo" });
const LAGER_BOTTLE = pickerOption(51, { alt_text: "Synthetic Lager Bottle" });

/** The brand slot's rule, as the API applies it: alcohol brand photos only for beer (1). */
const brandPicker = () =>
  vi.fn(async (query: PhotoPickerQuery) =>
    pickerResponse(
      query.brandCategoryId === 1
        ? [OPEN_LOGO, LAGER_BOTTLE]
        : [
            OPEN_LOGO,
            {
              ...LAGER_BOTTLE,
              eligible: false,
              reasons: [
                "It shows alcohol or tobacco without being marked as an alcohol brand photo.",
              ],
            },
          ],
      "brand",
    ),
  );

function buildMockApi(): AdminApiClient {
  const response: AdminBrandsResponse = {
    brands: SAMPLE_BRANDS,
    brand_categories: SAMPLE_CATEGORIES,
    branches: [
      {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      {
        id: 2,
        slug: "saipan-marpac",
        name: "Saipan Branch",
        territory_code: "MP",
        timezone: "Pacific/Saipan",
      },
    ],
    service_markets: [{ id: 1, slug: "fsm-yap", name: "Yap", region_group: "fsm" }],
    guam_date: "2026-12-09",
  };

  return {
    listBrands: vi.fn().mockResolvedValue(response),
    getPhotoPicker: brandPicker(),
    createBrand: vi.fn().mockImplementation(async (payload) => ({
      brand: {
        ...SAMPLE_BRANDS[0]!,
        id: 99,
        ...payload,
      },
    })),
    updateBrand: vi.fn().mockImplementation(async (id, payload) => {
      const existing = SAMPLE_BRANDS.find((b) => b.id === id) ?? SAMPLE_BRANDS[0]!;
      return { brand: { ...existing, ...payload } };
    }),
    deleteBrand: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
  } as unknown as AdminApiClient;
}

describe("BrandsView Staff Admin CRUD & Compliance", () => {
  it("keeps the API's order (no browser-locale sort) and has no Sort Order field (admin UX slice 1d)", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const brand = (id: number, name: string): AdminBrand => ({
      ...base,
      id,
      slug: `synthetic-order-${id}`,
      name,
      featured: false,
    });
    const api = buildMockApi();
    const listed = await api.listBrands();
    // The database's collation put Zebra first; a browser sort in English would put Åland first.
    (api.listBrands as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...listed,
      brands: [brand(41, "Synthetic Zebra"), brand(42, "Åland Synthetic")],
    });
    render(<BrandsView api={api} />);
    await waitFor(() => {
      expect(screen.getByTestId("admin-brand-row-synthetic-order-41")).toBeTruthy();
    });
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid^='admin-brand-row-']"),
    );
    expect(rows.map((row) => row.dataset.testid)).toEqual([
      "admin-brand-row-synthetic-order-41",
      "admin-brand-row-synthetic-order-42",
    ]);

    fireEvent.click(
      within(screen.getByTestId("admin-brand-row-synthetic-order-41")).getByRole("button", {
        name: "Edit",
      }),
    );
    const form = screen.getByTestId("inline-edit-brand-form-41");
    expect(form.textContent).not.toMatch(/Sort Order/i);
    expect(within(form).queryByRole("spinbutton")).toBeNull();
  });

  it("flags a row whose logo or hero photo is waiting for approval (M-Rights)", async () => {
    const [na, beer] = SAMPLE_BRANDS;
    const media = (id: number, waiting: boolean): AdminBrandMediaRef => ({
      id,
      object_key: `media/2026/synthetic-${id}-large.webp`,
      url: null,
      alt_text: "Synthetic photo",
      license_status: "licensed",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      waiting_for_approval: waiting,
    });
    const api = buildMockApi();
    const listed = await api.listBrands();
    (api.listBrands as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...listed,
      brands: [
        {
          ...na!,
          logo_media_asset_id: 60,
          logo_media: media(60, false),
          hero_media: media(61, true),
        },
        { ...beer!, logo_media_asset_id: 62, logo_media: media(62, false) },
      ],
    });
    render(<BrandsView api={api} />);
    const waitingRow = await screen.findByTestId("admin-brand-row-synthetic-na-beer-01");
    expect(within(waitingRow).getByTestId("photo-waiting-badge").textContent).toBe(
      "Photo waiting for approval",
    );
    const clearedRow = screen.getByTestId("admin-brand-row-synthetic-beer-01");
    expect(within(clearedRow).queryByTestId("photo-waiting-badge")).toBeNull();
  });

  it("takes a brand's new place from the API after a save (Featured first is the API's rule)", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const alpha = {
      ...base,
      id: 51,
      slug: "synthetic-alpha",
      name: "Synthetic Alpha",
      featured: false,
    };
    const zeta = {
      ...base,
      id: 52,
      slug: "synthetic-zeta",
      name: "Synthetic Zeta",
      featured: false,
    };
    const api = buildMockApi();
    const listed = await api.listBrands();
    (api.listBrands as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...listed, brands: [alpha, zeta] })
      .mockResolvedValue({ ...listed, brands: [{ ...zeta, featured: true }, alpha] });
    (api.updateBrand as ReturnType<typeof vi.fn>).mockResolvedValue({
      brand: { ...zeta, featured: true },
    });
    render(<BrandsView api={api} />);
    const row = await screen.findByTestId("admin-brand-row-synthetic-zeta");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const form = screen.getByTestId("inline-edit-brand-form-52");
    fireEvent.click(within(form).getByLabelText("Featured brand"));
    fireEvent.submit(form);
    await waitFor(() =>
      expect(api.updateBrand).toHaveBeenCalledWith(52, expect.objectContaining({ featured: true })),
    );

    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll<HTMLElement>("[data-testid^='admin-brand-row-']")).map(
          (r) => r.dataset.testid,
        ),
      ).toEqual(["admin-brand-row-synthetic-zeta", "admin-brand-row-synthetic-alpha"]),
    );
    expect(api.listBrands).toHaveBeenCalledTimes(3);
  });

  it("says the save worked but the order didn't update when the list refresh fails", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const zeta = {
      ...base,
      id: 52,
      slug: "synthetic-zeta",
      name: "Synthetic Zeta",
      featured: false,
    };
    const api = buildMockApi();
    const listed = await api.listBrands();
    (api.listBrands as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...listed, brands: [zeta] })
      .mockRejectedValue(new TypeError("offline"));
    (api.updateBrand as ReturnType<typeof vi.fn>).mockResolvedValue({
      brand: { ...zeta, name: "Synthetic Aardvark" },
    });
    render(<BrandsView api={api} />);
    const row = await screen.findByTestId("admin-brand-row-synthetic-zeta");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.submit(screen.getByTestId("inline-edit-brand-form-52"));

    expect(
      await screen.findByText(
        '"Synthetic Aardvark" updated. The list order didn\'t update. Press Refresh to see it in its place.',
      ),
    ).toBeTruthy();
    // The saved brand stays on screen.
    expect(screen.getByTestId("admin-brand-row-synthetic-zeta").textContent).toContain(
      "Synthetic Aardvark",
    );
  });

  it("drops an older list refresh that returns after a newer save", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const zeta = {
      ...base,
      id: 52,
      slug: "synthetic-zeta",
      name: "Synthetic Zeta",
      featured: false,
    };
    const api = buildMockApi();
    const listed = await api.listBrands();
    let finishOld: (value: unknown) => void = () => {};
    (api.listBrands as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...listed, brands: [zeta] })
      // The first save's refresh is slow and carries the first rename.
      .mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)))
      .mockResolvedValue({ ...listed, brands: [{ ...zeta, name: "Synthetic Second" }] });
    (api.updateBrand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ brand: { ...zeta, name: "Synthetic First" } })
      .mockResolvedValueOnce({ brand: { ...zeta, name: "Synthetic Second" } });
    render(<BrandsView api={api} />);
    const row = () => screen.getByTestId("admin-brand-row-synthetic-zeta");
    await screen.findByTestId("admin-brand-row-synthetic-zeta");

    fireEvent.click(within(row()).getByRole("button", { name: "Edit" }));
    fireEvent.submit(screen.getByTestId("inline-edit-brand-form-52"));
    await waitFor(() => expect(row().textContent).toContain("Synthetic First"));
    fireEvent.click(within(row()).getByRole("button", { name: "Edit" }));
    fireEvent.submit(screen.getByTestId("inline-edit-brand-form-52"));
    await waitFor(() => expect(row().textContent).toContain("Synthetic Second"));

    await act(async () => finishOld({ ...listed, brands: [{ ...zeta, name: "Synthetic First" }] }));
    await waitFor(() => expect(row().textContent).toContain("Synthetic Second"));
    expect(row().textContent).not.toContain("Synthetic First");
  });

  it("two quick saves on a first-in-first-out network: two refreshes, no false error", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const alpha = { ...base, id: 51, slug: "synthetic-alpha", name: "Synthetic Alpha" };
    const beta = { ...base, id: 52, slug: "synthetic-beta", name: "Synthetic Beta" };
    const api = buildMockApi();
    const listed = await api.listBrands();
    const refreshes: Array<(value: unknown) => void> = [];
    (api.listBrands as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...listed, brands: [alpha, beta] })
      .mockImplementation(() => new Promise((resolve) => refreshes.push(resolve)));
    (api.updateBrand as ReturnType<typeof vi.fn>).mockImplementation(async (id: number) => ({
      brand: id === 51 ? alpha : beta,
    }));
    render(<BrandsView api={api} />);
    await screen.findByTestId("admin-brand-row-synthetic-alpha");

    for (const [slug, id] of [
      ["synthetic-alpha", 51],
      ["synthetic-beta", 52],
    ] as const) {
      fireEvent.click(
        within(screen.getByTestId(`admin-brand-row-${slug}`)).getByRole("button", { name: "Edit" }),
      );
      fireEvent.submit(screen.getByTestId(`inline-edit-brand-form-${id}`));
      await waitFor(() => expect(refreshes.length).toBe(id - 50));
    }
    // Replies arrive in the order they were sent.
    await act(async () => refreshes[0]!({ ...listed, brands: [alpha, beta] }));
    await act(async () => refreshes[1]!({ ...listed, brands: [alpha, beta] }));

    expect(api.listBrands).toHaveBeenCalledTimes(4); // the test's own call, the load, two refreshes
    expect(screen.queryByText(/didn't update/)).toBeNull();
  });

  it("a Refresh during a save never leaves the loading skeleton up", async () => {
    const base = SAMPLE_BRANDS[0]!;
    const alpha = { ...base, id: 51, slug: "synthetic-alpha", name: "Synthetic Alpha" };
    const api = buildMockApi();
    const listed = await api.listBrands();
    let finishRefreshButton: (value: unknown) => void = () => {};
    let finishSave: (value: unknown) => void = () => {};
    (api.listBrands as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ...listed, brands: [alpha] })
      .mockImplementationOnce(() => new Promise((resolve) => (finishRefreshButton = resolve)))
      .mockResolvedValue({ ...listed, brands: [alpha] });
    (api.updateBrand as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => (finishSave = resolve)),
    );
    render(<BrandsView api={api} />);
    const row = await screen.findByTestId("admin-brand-row-synthetic-alpha");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.submit(screen.getByTestId("inline-edit-brand-form-51"));

    // Refresh while the save is out; then the save lands and starts its own list refresh.
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    await act(async () => finishSave({ brand: alpha }));
    await act(async () => finishRefreshButton({ ...listed, brands: [alpha] }));

    await waitFor(() => expect(document.querySelector(".animate-pulse")).toBeNull());
    expect(screen.getByTestId("admin-brand-row-synthetic-alpha")).toBeTruthy();
  });

  it("renders single-row division filter chips (UI-01), persists URL params (UX-05), supports inline edit below the edited row (UI-07), and inline delete without window.confirm", async () => {
    const api = buildMockApi();
    render(<BrandsView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("admin-brand-row-synthetic-na-beer-01")).toBeTruthy();
    });
    // Spec v8 §4.0: no 21+ toggle, lock or badge anywhere in the brand admin.
    expect(screen.getByTestId("admin-brands-view").textContent).not.toMatch(/21\+/);

    // Single-row scroll chips (UI-01)
    const scrollRow = document.querySelector("[data-scroll-row]");
    expect(scrollRow).not.toBeNull();
    expect(scrollRow?.className).toContain("flex-nowrap");

    // Clicking division chip updates URL search params (UX-05)
    fireEvent.click(screen.getByRole("button", { name: /Non-Alcoholic Beverages/i }));
    expect(window.location.search).toContain("brand_category=non-alcoholic");
    expect(screen.queryByTestId("admin-brand-row-synthetic-beer-01")).toBeNull();

    // Inline edit opens directly inside/below the edited row (UI-07)
    const naRow = screen.getByTestId("admin-brand-row-synthetic-na-beer-01");
    fireEvent.click(within(naRow).getByRole("button", { name: "Edit" }));

    const inlineForm = within(naRow).getByTestId("inline-edit-brand-form-10");
    expect(inlineForm).toBeTruthy();

    expect(within(inlineForm).queryByTestId("brand-age-gate-controls")).toBeNull();
    expect(within(inlineForm).queryByLabelText(/Unlock 21\+ gate/i)).toBeNull();
    fireEvent.change(within(inlineForm).getByLabelText(/Summary/i), {
      target: { value: "Synthetic zero-alcohol malt." },
    });
    fireEvent.click(within(inlineForm).getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(api.updateBrand).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ summary: "Synthetic zero-alcohol malt." }),
      );
    });
    const sent = (api.updateBrand as ReturnType<typeof vi.fn>).mock.calls[0]![1];
    expect(sent).not.toHaveProperty("age_gate_21");
    expect(sent).not.toHaveProperty("age_gate_override_reason");

    // Inline delete confirmation (no window.confirm)
    fireEvent.click(within(naRow).getByRole("button", { name: "Delete" }));
    const confirmBox = within(naRow).getByTestId("confirm-delete-brand-synthetic-na-beer-01");
    fireEvent.click(within(confirmBox).getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(api.deleteBrand).toHaveBeenCalledWith(10);
      expect(screen.queryByTestId("admin-brand-row-synthetic-na-beer-01")).toBeNull();
    });
  });

  it("asks the brand picker with the chosen kind, clears photos a new kind can't use, and hides pickers for Tobacco", async () => {
    const api = buildMockApi();
    render(<BrandsView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("admin-brand-row-synthetic-na-beer-01")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Add Brand/i }));
    const form = screen.getByTestId("create-brand-form");

    const divisionSelect = within(form).getByLabelText("Division");
    const choose = async (field: string, alt: string) => {
      fireEvent.click(
        within(within(form).getByTestId(field)).getByRole("button", {
          name: /Choose photo|Change photo/,
        }),
      );
      const dialog = await screen.findByTestId("photo-picker-dialog");
      const grid = await within(dialog).findByTestId("photo-picker-grid");
      const tile = within(grid).queryByRole("button", { name: new RegExp(alt) });
      if (tile) fireEvent.click(tile);
      else fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
      return tile !== null;
    };

    // Non-alcohol division: the picker asks the API with that kind; no alcohol imagery offered.
    fireEvent.change(divisionSelect, { target: { value: "4" } });
    expect(within(form).getByTestId("brand-media-pickers")).toBeTruthy();
    expect(await choose("brand-logo", "Synthetic Lager Bottle")).toBe(false);
    expect(api.getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "brand", brandCategoryId: 4 }),
    );

    // Beer division: alcohol brand imagery is offered too.
    fireEvent.change(divisionSelect, { target: { value: "1" } });
    expect(within(form).getByTestId("brand-media-rule").textContent).toContain(
      "alcohol brand photos",
    );
    expect(await choose("brand-logo", "Synthetic Lager Bottle")).toBe(true);
    expect(await choose("brand-hero", "Synthetic Open Tea Logo")).toBe(true);

    // Moving to a non-alcohol division takes off the alcohol logo and says why; the open photo stays.
    fireEvent.change(divisionSelect, { target: { value: "4" } });
    const cleared = await within(form).findByTestId("brand-logo-cleared");
    expect(cleared.textContent).toContain("Synthetic Lager Bottle");
    expect(within(form).getByTestId("brand-logo-current").textContent).toBe("No logo");
    expect(within(form).getByTestId("brand-hero-current").textContent).toBe(
      "Synthetic Open Tea Logo",
    );
    fireEvent.change(divisionSelect, { target: { value: "1" } });

    // Switching to Tobacco hides media pickers and displays statutory 21 CFR / 11 GCA Ch. 6 notice
    fireEvent.change(divisionSelect, { target: { value: "6" } });

    expect(within(form).queryByTestId("brand-media-pickers")).toBeNull();
    expect(within(form).getByTestId("tobacco-media-blocked-notice").textContent).toContain(
      "11 GCA Ch. 6",
    );
  });
});

describe("Brand photos: Save waits for the check against a new kind (#80)", () => {
  it("holds Save while a chosen photo is checked against the new kind, and while that check failed", async () => {
    const api = buildMockApi();
    let failNonBeer = true;
    (api as unknown as { getPhotoPicker: ReturnType<typeof vi.fn> }).getPhotoPicker = vi.fn(
      async (query: PhotoPickerQuery) => {
        if (query.brandCategoryId !== 1 && query.includeId && failNonBeer)
          throw new Error("offline");
        return pickerResponse([OPEN_LOGO, LAGER_BOTTLE], "brand");
      },
    );
    render(<BrandsView api={api} />);
    await waitFor(() =>
      expect(screen.getByTestId("admin-brand-row-synthetic-na-beer-01")).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Add Brand/i }));
    const form = screen.getByTestId("create-brand-form");
    fireEvent.change(within(form).getByLabelText("Division"), { target: { value: "1" } });
    fireEvent.click(
      within(within(form).getByTestId("brand-logo")).getByRole("button", { name: /Choose photo/ }),
    );
    const grid = await screen.findByTestId("photo-picker-grid");
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic Lager Bottle/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    const save = within(form).getByRole("button", { name: /Create Brand/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    fireEvent.change(within(form).getByLabelText("Division"), { target: { value: "4" } });
    expect(save.disabled).toBe(true);
    const failed = await within(form).findByTestId("brand-logo-check-failed");
    expect(save.disabled).toBe(true);
    expect(within(form).getByTestId("brand-logo-current").textContent).toBe(
      "Synthetic Lager Bottle",
    );
    failNonBeer = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(save.disabled).toBe(false));
  });
});
