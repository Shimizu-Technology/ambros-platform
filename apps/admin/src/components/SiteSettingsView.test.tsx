// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    getSiteSettings: vi.fn().mockResolvedValue({ site_settings: SETTINGS }),
    updateSiteSettings: vi.fn().mockResolvedValue({ site_settings: SETTINGS }),
    listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [media(1), media(2), media(4)] }),
  } as unknown as AdminApiClient;
}

describe("SiteSettingsView homepage mosaic", () => {
  afterEach(() => cleanup());

  it("loads open-safe photos only, flags photos the public site now hides, and saves the ordered list", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Homepage Mosaic" })).toBeTruthy();
    });
    expect(api.listMediaAssets).toHaveBeenCalledWith({ eligibleFor: "mosaic" });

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
    fireEvent.click(screen.getByRole("button", { name: /Save Site Settings/i }));

    await waitFor(() => {
      expect(api.updateSiteSettings).toHaveBeenCalledWith(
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

  it("refuses to save a malformed focal point", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    await waitFor(() => {
      expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Focal point for Synthetic photo 2"), {
      target: { value: "top left" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Site Settings/i }));
    await waitFor(() => {
      expect(screen.getByText(/Mosaic focal points look like/)).toBeTruthy();
    });
    expect(api.updateSiteSettings).not.toHaveBeenCalled();
  });
});
