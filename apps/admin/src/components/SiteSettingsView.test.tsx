// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SiteSettingsView } from "./SiteSettingsView";
import type { AdminApiClient } from "../lib/api";
import type { AdminMediaAsset, AdminSiteSettings } from "../types/admin";

function media(id: number, overrides: Partial<AdminMediaAsset> = {}): AdminMediaAsset {
  return {
    id,
    object_key: `poc-v1/mosaic-spec/photo-${id}.jpg`,
    public_url: null,
    url: `https://media.shimizu-technology.com/poc-v1/mosaic-spec/photo-${id}.jpg`,
    alt_text: `Synthetic photo ${id}`,
    license_status: "licensed",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    shows_minors: false,
    usage_scope: "archival_corporate",
    serveable_in_current_mode: true,
    mosaic_safe: true,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

const flaggedLater = media(3, { shows_minors: true, mosaic_safe: false });

const SETTINGS: AdminSiteSettings = {
  id: 1,
  age_gate_copy_version: 1,
  hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
  hero_headline: "Generations serving Micronesia.",
  hero_subheadline: "Synthetic subheadline.",
  hero_then_label: "Ypao Road · 1960s",
  hero_now_label: "Harmon · Today",
  hero_then_media_id: null,
  hero_now_media_id: null,
  hero_mosaic_target_media_id: 1,
  hero_mosaic_target_media: media(1),
  hero_mosaic_tiles: [
    { id: 10, media_asset_id: 2, focal_point: "50% 30%", sort_order: 0, media_asset: media(2) },
    { id: 11, media_asset_id: 3, focal_point: null, sort_order: 1, media_asset: flaggedLater },
  ],
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  current_guam_bridge_copy: "Bridge copy.",
  terms_markdown: "# Terms",
  privacy_markdown: "# Privacy",
  applicant_privacy_notice: "Applicant notice.",
  footer_greeting: "Håfa adai.",
  updated_by_staff_user_id: 1,
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
};

function mockApi() {
  return {
    getHomepage: vi.fn().mockResolvedValue({ homepage: SETTINGS }),
    updateHomepage: vi.fn().mockResolvedValue({ homepage: SETTINGS }),
    getSiteSettings: vi.fn().mockResolvedValue({ site_settings: SETTINGS }),
    updateSiteSettings: vi.fn().mockResolvedValue({ site_settings: SETTINGS }),
    listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [media(1), media(2), media(4)] }),
  } as unknown as AdminApiClient;
}

describe("SiteSettingsView homepage mosaic", () => {
  afterEach(() => cleanup());

  it("loads open-safe photos only, flags photos the public site now hides, and saves the ordered list", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Homepage Mosaic/ })).toBeTruthy();
    });
    expect(api.listMediaAssets).toHaveBeenCalledWith({ eligibleFor: "open_page" });

    // A photo flagged after it was added is called out as hidden from the public mosaic.
    expect(
      within(screen.getByTestId("mosaic-tile-3")).getByText(/Hidden from the public mosaic/),
    ).toBeTruthy();

    // Add photo 4, move it to the top, remove the flagged photo, then save.
    await waitFor(() => {
      expect(
        within(screen.getByLabelText("Add an Open-Safe Photo")).getByText("Synthetic photo 4"),
      ).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Add an Open-Safe Photo"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /Add to Mosaic/i }));
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic photo 4 up" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Synthetic photo 3 from the mosaic" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic photo 4 up" }));
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));

    await waitFor(() => {
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({
          hero_mosaic_target_media_id: 1,
          hero_mosaic_tiles: [
            { media_asset_id: 4, focal_point: null },
            { media_asset_id: 2, focal_point: "50% 30%" },
          ],
        }),
      );
    });
  });

  it("does not resend unchanged mosaic tiles when only other settings change", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => {
      expect(screen.getByLabelText("Footer Greeting")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Footer Greeting"), { target: { value: "Håfa adai!" } });
    fireEvent.change(screen.getByLabelText("Brands Door Photo"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => {
      expect(api.updateHomepage).toHaveBeenCalled();
    });
    const payload = (api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload.footer_greeting).toBe("Håfa adai!");
    expect(payload.brands_door_media_id).toBe(2);
    expect(payload).not.toHaveProperty("hero_mosaic_tiles");
  });

  it("re-checks a pending add after Reset so the same photo is never added twice", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => {
      expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Synthetic photo 2 from the mosaic" }),
    );
    await waitFor(() => {
      expect(
        within(screen.getByLabelText("Add an Open-Safe Photo")).getByText("Synthetic photo 2"),
      ).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Add an Open-Safe Photo"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /Reset Changes/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add to Mosaic/i }));
    expect(screen.getAllByTestId("mosaic-tile-2")).toHaveLength(1);
  });

  it("keeps a neutral label and offers Retry when the photo list fails to load", async () => {
    const api = mockApi();
    (api.listMediaAssets as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ media_assets: [media(1), media(2), media(4)] });
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry photos/i })).toBeTruthy();
    });
    const target = screen.getByLabelText(/Hero Photo/) as HTMLSelectElement;
    expect(target.selectedOptions[0]?.textContent).not.toMatch(/no longer open-safe/);

    fireEvent.change(screen.getByLabelText("Footer Greeting"), { target: { value: "Kept edit" } });
    fireEvent.click(screen.getByRole("button", { name: /Retry photos/i }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Retry photos/i })).toBeNull();
    });
    expect((screen.getByLabelText("Footer Greeting") as HTMLInputElement).value).toBe("Kept edit");
  });

  it("refuses to save a malformed focal point", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => {
      expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Focal point for Synthetic photo 2"), {
      target: { value: "120% 40%" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => {
      expect(screen.getByText(/Mosaic focal points look like/)).toBeTruthy();
    });
    expect(api.updateHomepage).not.toHaveBeenCalled();
  });
});

describe("SiteSettingsView legal copy (admin.site_settings)", () => {
  afterEach(() => cleanup());

  it("loads only /site_settings, shows no homepage fields, and sends only legal fields", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="legal" />);
    await waitFor(() => {
      expect(screen.getByLabelText("Current Guam Age Gate Copy Version")).toBeTruthy();
    });
    expect(api.getHomepage).not.toHaveBeenCalled();
    expect(api.listMediaAssets).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Hero Headline")).toBeNull();
    expect(screen.queryByLabelText("Footer Greeting")).toBeNull();

    fireEvent.change(screen.getByLabelText("Terms of Use Markdown (IARD)"), {
      target: { value: "# Updated terms" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Site Settings/i }));
    await waitFor(() => {
      expect(api.updateSiteSettings).toHaveBeenCalledTimes(1);
    });
    const payload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(Object.keys(payload).sort()).toEqual([
      "age_gate_copy_version",
      "applicant_privacy_notice",
      "privacy_markdown",
      "responsible_drinking_notice",
      "terms_markdown",
    ]);
    expect(payload.terms_markdown).toBe("# Updated terms");
  });

  it("keeps Retry photos usable for read-only staff when the photo list fails", async () => {
    const api = mockApi();
    (api.listMediaAssets as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ media_assets: [media(1)] });
    render(<SiteSettingsView api={api} mode="homepage" canEdit={false} />);

    const retries = await screen.findAllByRole("button", { name: /Retry photos/ });
    expect(retries).toHaveLength(1);
    expect((retries[0] as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(retries[0]!);
    await waitFor(() => {
      expect(api.listMediaAssets).toHaveBeenCalledTimes(2);
    });
  });

  it("is read-only for view-level access: inputs disabled and no save button", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" canEdit={false} />);
    await waitFor(() => {
      expect(screen.getByText("You can view this page but not change it.")).toBeTruthy();
    });
    expect(screen.getByLabelText("Hero Headline").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /Save Homepage/i })).toBeNull();
  });

  it("shows view-only staff no mosaic move arrows or drag handles", async () => {
    render(<SiteSettingsView api={mockApi()} mode="homepage" canEdit={false} />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Drag to move/ })).toBeNull();
  });

  it("withdraws mosaic Undo and holds moves while the homepage saves", async () => {
    const api = mockApi();
    let finish: (value: unknown) => void = () => {};
    (api.updateHomepage as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-3")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic photo 3 up" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    const order = () => screen.getAllByTestId(/^mosaic-tile-/).map((tile) => tile.dataset.testid);
    const before = order();

    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => expect(api.updateHomepage).toHaveBeenCalled());
    // The save sends this order, so putting the old one back now would be silently lost.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic photo 3 up" }));
    expect(order()).toEqual(before);
    await act(async () => finish({ homepage: SETTINGS }));
  });

  it("drops Undo once a mosaic photo is removed after a move, instead of crashing", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} mode="homepage" />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-3")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic photo 3 up" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Synthetic photo 2 from the mosaic" }),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByTestId("mosaic-tile-2")).toBeNull();
    expect(screen.getByTestId("mosaic-tile-3")).toBeTruthy();
  });
});
