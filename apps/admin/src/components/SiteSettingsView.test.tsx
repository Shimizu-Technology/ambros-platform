// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SiteSettingsView } from "./SiteSettingsView";
import type { AdminApiClient } from "../lib/api";
import { fakeGetPhotoPicker, pickerOption } from "../test/photoPicker";
import type { AdminMosaicMediaRef, AdminSiteSettings } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";

function media(id: number, overrides: Partial<AdminMosaicMediaRef> = {}): AdminMosaicMediaRef {
  return {
    id,
    object_key: `poc-v1/mosaic-spec/photo-${id}.jpg`,
    url: `https://media.shimizu-technology.com/poc-v1/mosaic-spec/photo-${id}.jpg`,
    alt_text: `Synthetic photo ${id}`,
    license_status: "licensed",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    shows_minors: false,
    usage_scope: "archival_corporate",
    serveable_in_current_mode: true,
    mosaic_safe: true,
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
  brands_door_media_id: null,
  team_media_id: 5,
  team_media: media(5, { alt_text: "Synthetic saved team" }),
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
    getPhotoPicker: fakeGetPhotoPicker([1, 2, 4, 5].map((id) => pickerOption(id))),
  } as unknown as AdminApiClient & { getPhotoPicker: ReturnType<typeof fakeGetPhotoPicker> };
}

/** Opens a picker dialog and chooses a photo by its description. */
async function choosePhoto(opener: HTMLElement, alt: string) {
  fireEvent.click(opener);
  const dialog = await screen.findByTestId("photo-picker-dialog");
  const grid = await within(dialog).findByTestId("photo-picker-grid");
  fireEvent.click(within(grid).getByRole("button", { name: new RegExp(alt) }));
  await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
}

afterEach(() => {
  while (scrollLockCount() > 0) unlockScroll();
});

describe("SiteSettingsView homepage mosaic", () => {
  afterEach(() => cleanup());

  it("loads open-safe photos only, flags photos the public site now hides, and saves the ordered list", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Homepage Mosaic/ })).toBeTruthy();
    });
    await waitFor(() =>
      expect(api.getPhotoPicker).toHaveBeenCalledWith(
        expect.objectContaining({ slot: "homepage", includeId: 1 }),
      ),
    );

    // A photo flagged after it was added is called out as hidden from the public mosaic.
    expect(
      within(screen.getByTestId("mosaic-tile-3")).getByText(/Hidden from the public mosaic/),
    ).toBeTruthy();

    // Add photo 4, move it to the top, remove the flagged photo, then save.
    await choosePhoto(screen.getByTestId("homepage-mosaic-add"), "Synthetic photo 4");
    expect(screen.getByTestId("mosaic-tile-4")).toBeTruthy();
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
    render(<SiteSettingsView api={api} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Footer Greeting")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Footer Greeting"), { target: { value: "Håfa adai!" } });
    await choosePhoto(
      within(screen.getByTestId("homepage-brands-door")).getByRole("button", {
        name: /Choose photo/,
      }),
      "Synthetic photo 2",
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => {
      expect(api.updateHomepage).toHaveBeenCalled();
    });
    const payload = (api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload.footer_greeting).toBe("Håfa adai!");
    expect(payload.brands_door_media_id).toBe(2);
    expect(payload).not.toHaveProperty("hero_mosaic_tiles");
    // Then and now go only when they change.
    expect(payload).not.toHaveProperty("hero_then_media_id");
  });

  it("never offers a photo that's already in the mosaic", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy());
    fireEvent.click(screen.getByTestId("homepage-mosaic-add"));
    const dialog = await screen.findByTestId("photo-picker-dialog");
    const grid = await within(dialog).findByTestId("photo-picker-grid");
    expect(within(grid).queryByRole("button", { name: /Synthetic photo 2/ })).toBeNull();
    expect(within(grid).getByRole("button", { name: /Synthetic photo 4/ })).toBeTruthy();
  });

  it("chooses the then and now photos with the homepage picker and saves them", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    await waitFor(() => expect(screen.getByTestId("homepage-hero-then")).toBeTruthy());
    await choosePhoto(
      within(screen.getByTestId("homepage-hero-then")).getByRole("button", {
        name: /Choose photo/,
      }),
      "Synthetic photo 4",
    );
    expect(api.getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "homepage" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() =>
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({ hero_then_media_id: 4 }),
      ),
    );
  });

  it("refuses to save a malformed focal point", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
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

describe("SiteSettingsView read-only homepage", () => {
  afterEach(() => cleanup());

  it("shows read-only staff the saved photos without picker buttons or picker requests", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} canEdit={false} />);
    const team = await screen.findByTestId("homepage-team");
    expect(within(team).getByText("Synthetic saved team")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Choose photo|Change photo/ })).toBeNull();
    expect(screen.queryByTestId("homepage-mosaic-add")).toBeNull();
    expect(api.getPhotoPicker).not.toHaveBeenCalled();
  });

  it("is read-only for view-level access: inputs disabled and no save button", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} canEdit={false} />);
    await waitFor(() => {
      expect(screen.getByText("You can view this page but not change it.")).toBeTruthy();
    });
    expect(screen.getByLabelText("Hero Headline").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /Save Homepage/i })).toBeNull();
  });

  it("shows view-only staff no mosaic move arrows or drag handles", async () => {
    render(<SiteSettingsView api={mockApi()} canEdit={false} />);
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
    render(<SiteSettingsView api={api} />);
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
    render(<SiteSettingsView api={api} />);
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

describe("SiteSettingsView photo review fixes (#80)", () => {
  afterEach(() => cleanup());

  it("keeps the server's verdict on a saved photo for read-only staff", async () => {
    const api = mockApi();
    const flagged = {
      ...SETTINGS,
      team_media: media(5, {
        alt_text: "Synthetic saved team",
        shows_minors: true,
        open_page_safe: false,
      }),
    };
    (api.getHomepage as ReturnType<typeof vi.fn>).mockResolvedValue({ homepage: flagged });
    render(<SiteSettingsView api={api} canEdit={false} />);
    const team = await screen.findByTestId("homepage-team");
    expect(within(team).getByTestId("homepage-team-warning").textContent).toContain("Shows minors");
    expect(api.getPhotoPicker).not.toHaveBeenCalled();
  });

  it("returns focus to Add a photo to the mosaic after choosing one", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy());
    await choosePhoto(screen.getByTestId("homepage-mosaic-add"), "Synthetic photo 4");
    expect(document.activeElement).toBe(screen.getByTestId("homepage-mosaic-add"));
  });
});
