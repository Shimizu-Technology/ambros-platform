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
  then_now_heading: "Same family. New address.",
  then_now_lede: "Synthetic line.",
  then_caption_title: "Then · Synthetic Road",
  then_caption_text: "Synthetic then caption.",
  now_caption_title: "Now · Synthetic Park",
  now_caption_text: "Synthetic now caption.",
  company_cards: [
    {
      branch_slug: "guam-hq",
      name: "Ambros Inc.",
      detail: "Synthetic HQ",
      label: "Guam · since 1949",
    },
    { branch_slug: "saipan-marpac", name: "MarPac", detail: "Synthetic", label: "Saipan" },
    { branch_slug: "palau-shimbros", name: "Shimbros", detail: "Synthetic", label: "Palau" },
    { branch_slug: "american-samoa-sopac", name: "SoPac", detail: "Synthetic", label: "Samoa" },
  ],
  founder_media_id: null,
  founder_family_media_id: null,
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
      expect(screen.getByRole("heading", { name: /Homepage photos and mosaic/ })).toBeTruthy();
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
      expect(screen.getByLabelText("Greeting at the bottom of every page")).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText("Greeting at the bottom of every page"), {
      target: { value: "Håfa adai!" },
    });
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

  it("sets a mosaic tile's focus point on the photo itself (no typing), and back to the middle", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    await waitFor(() => expect(screen.getByTestId("mosaic-tile-2")).toBeTruthy());
    expect(screen.queryByRole("textbox", { name: /Focal point/ })).toBeNull();

    // The keyboard moves the dot 5% at a time (a tap places it where the photo was touched).
    const area = screen.getByTestId("mosaic-focal-2");
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.keyDown(area, { key: "ArrowDown" });
    expect(area.getAttribute("aria-valuetext")).toBe("55% across, 35% down");
    // A tile with no focus point yet starts in the middle, with no "Use the middle" button.
    expect(
      within(screen.getByTestId("mosaic-tile-3")).queryByRole("button", {
        name: "Use the middle",
      }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() =>
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({
          hero_mosaic_tiles: [
            { media_asset_id: 2, focal_point: "55% 35%" },
            { media_asset_id: 3, focal_point: null },
          ],
        }),
      ),
    );

    fireEvent.click(
      within(screen.getByTestId("mosaic-tile-2")).getByRole("button", { name: "Use the middle" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => expect(api.updateHomepage).toHaveBeenCalledTimes(2));
    expect(
      (api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[1]![0].hero_mosaic_tiles[0],
    ).toEqual({ media_asset_id: 2, focal_point: null });
  });
});

// Slice W2: the "Then and now" words, the company cards and the founder photos are edited here.
describe("SiteSettingsView homepage words (W2)", () => {
  afterEach(() => cleanup());

  it("no longer offers the Current Guam text that no page showed", async () => {
    render(<SiteSettingsView api={mockApi()} />);
    await screen.findByLabelText("Heading");
    expect(screen.queryByText(/Bridge/i)).toBeNull();
    expect(screen.queryByText(/Current Guam/i)).toBeNull();
  });

  it("saves the Then and now heading and captions in plain words", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    fireEvent.change(await screen.findByLabelText("Heading"), {
      target: { value: "  Two homes, one family.  " },
    });
    fireEvent.change(screen.getByLabelText("Newer photo: caption"), {
      target: { value: "Synthetic new caption." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() =>
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({
          then_now_heading: "Two homes, one family.",
          now_caption_text: "Synthetic new caption.",
          then_caption_title: "Then · Synthetic Road",
        }),
      ),
    );
    // The company cards didn't change, so the save leaves them out.
    expect((api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0]).not.toHaveProperty(
      "company_cards",
    );
  });

  it("edits one island company card and sends all four in order", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    const palau = await screen.findByTestId("company-card-palau-shimbros");
    expect(within(palau).getByText("Palau")).toBeTruthy();
    fireEvent.change(within(palau).getByLabelText("Company name"), {
      target: { value: "Shimbros International" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => expect(api.updateHomepage).toHaveBeenCalled());
    const cards = (api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0].company_cards;
    expect(cards.map((card: { branch_slug: string }) => card.branch_slug)).toEqual([
      "guam-hq",
      "saipan-marpac",
      "palau-shimbros",
      "american-samoa-sopac",
    ]);
    expect(cards[2]).toEqual({
      branch_slug: "palau-shimbros",
      name: "Shimbros International",
      detail: "Synthetic",
      label: "Palau",
    });
  });

  it("picks the founder portrait from the founder story photos and saves it", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    const founder = await screen.findByTestId("homepage-founder");
    await choosePhoto(
      within(founder).getByRole("button", { name: /Choose photo/ }),
      "Synthetic photo 4",
    );
    expect(api.getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "founder" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() =>
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({ founder_media_id: 4 }),
      ),
    );
    expect((api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0]).not.toHaveProperty(
      "founder_family_media_id",
    );
  });

  it("shows a saved supplier photo in the founder slot without a false warning (open-corporate rule)", async () => {
    const supplier = media(8, {
      alt_text: "Synthetic supplier portrait",
      needs_supplier_clearance: true,
      mosaic_safe: false,
      open_page_safe: false,
    });
    const api = mockApi();
    (api.getHomepage as ReturnType<typeof vi.fn>).mockResolvedValue({
      homepage: { ...SETTINGS, founder_media_id: 8, founder_media: supplier },
    });
    render(<SiteSettingsView api={api} canEdit={false} />);
    const founder = await screen.findByTestId("homepage-founder");
    expect(within(founder).getByText("Synthetic supplier portrait")).toBeTruthy();
    expect(within(founder).queryByText(/supplier clearance|can't be used|hidden/i)).toBeNull();
  });

  it("asks before leaving with unsaved changes, and stops asking once they're saved", async () => {
    const api = mockApi();
    render(<SiteSettingsView api={api} />);
    const heading = await screen.findByLabelText("Heading");
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    fireEvent.change(heading, { target: { value: "Synthetic unsaved heading" } });
    expect(leave()).toBe(true);
    (api.updateHomepage as ReturnType<typeof vi.fn>).mockResolvedValue({
      homepage: { ...SETTINGS, then_now_heading: "Synthetic unsaved heading" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => expect(screen.getByText(/Homepage saved/)).toBeTruthy());
    // The saved form becomes the clean copy in the same save; wait for that render too.
    await waitFor(() => expect(leave()).toBe(false));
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
    expect(screen.getByLabelText("Headline").matches(":disabled")).toBe(true);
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
