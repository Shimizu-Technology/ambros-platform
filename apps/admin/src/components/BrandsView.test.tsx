// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrandsView } from "./BrandsView";
import type { AdminApiClient } from "../lib/api";
import type {
  AdminBrand,
  AdminBrandCategory,
  AdminBrandsResponse,
  AdminMediaAsset,
} from "../types/admin";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

const SAMPLE_CATEGORIES: AdminBrandCategory[] = [
  {
    id: 1,
    slug: "beer",
    name: "Beer & Malt Beverages",
    description: "Regulated 21+ beer division.",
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
    name: "Tobacco (Corporate 21+)",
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
    age_gate_21: true,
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
    age_gate_21: true,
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

const SAMPLE_MEDIA: AdminMediaAsset[] = [
  {
    id: 50,
    object_key: "brands/open-tea-logo.jpg",
    public_url: "https://media.shimizu-technology.com/brands/open-tea-logo.jpg",
    url: "https://media.shimizu-technology.com/brands/open-tea-logo.jpg",
    alt_text: "Synthetic Open Tea Logo",
    license_status: "ambros_official",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    usage_scope: "open_corporate",
    serveable_in_current_mode: true,
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
  },
];

function buildMockApi(options: { canOverrideAgeGate?: boolean } = {}): AdminApiClient {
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
    can_override_age_gate: options.canOverrideAgeGate ?? true,
    guam_date: "2026-12-09",
  };

  return {
    listBrands: vi.fn().mockResolvedValue(response),
    listMediaAssets: vi.fn().mockResolvedValue({ media_assets: SAMPLE_MEDIA }),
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
  it("renders single-row division filter chips (UI-01), persists URL params (UX-05), supports inline edit below the edited row (UI-07), and inline delete without window.confirm", async () => {
    const api = buildMockApi({ canOverrideAgeGate: true });
    render(<BrandsView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("admin-brand-row-synthetic-na-beer-01")).toBeTruthy();
    });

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

    // Super Admin unlocking Non-Alcoholic brand reveals required Audit Reason field and sends it
    const unlockCheckbox = within(inlineForm).getByLabelText(/Unlock 21\+ gate/i);
    fireEvent.click(unlockCheckbox);

    const reasonInput = within(inlineForm).getByPlaceholderText(/Confirmed standalone iced tea/i);
    fireEvent.change(reasonInput, {
      target: { value: "Verified standalone non-alcoholic tea with zero alcohol branding" },
    });

    fireEvent.click(within(inlineForm).getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(api.updateBrand).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          age_gate_21: false,
          age_gate_override_reason:
            "Verified standalone non-alcoholic tea with zero alcohol branding",
        }),
      );
    });

    // Inline delete confirmation (no window.confirm)
    fireEvent.click(within(naRow).getByRole("button", { name: "Delete" }));
    const confirmBox = within(naRow).getByTestId("confirm-delete-brand-synthetic-na-beer-01");
    fireEvent.click(within(confirmBox).getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(api.deleteBrand).toHaveBeenCalledWith(10);
      expect(screen.queryByTestId("admin-brand-row-synthetic-na-beer-01")).toBeNull();
    });
  });

  it("hides/disables media pickers for Tobacco division and disables NA 21+ unlock for marketing role", async () => {
    const api = buildMockApi({ canOverrideAgeGate: false });
    render(<BrandsView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("admin-brand-row-synthetic-na-beer-01")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Add Brand/i }));
    const form = screen.getByTestId("create-brand-form");

    // Default division is Non-Alcoholic; marketing cannot uncheck 21+ gate
    const unlockCheckbox = within(form).getByLabelText(/Unlock 21\+ gate/i) as HTMLInputElement;
    expect(unlockCheckbox.disabled).toBe(true);
    expect(within(form).getByTestId("brand-media-pickers")).toBeTruthy();

    // Switching to Tobacco hides media pickers and displays statutory 21 CFR / 11 GCA Ch. 6 notice
    const divisionSelect = within(form).getByLabelText("Division");
    fireEvent.change(divisionSelect, { target: { value: "6" } });

    expect(within(form).queryByTestId("brand-media-pickers")).toBeNull();
    expect(within(form).getByTestId("tobacco-media-blocked-notice").textContent).toContain(
      "11 GCA Ch. 6",
    );
  });
});
