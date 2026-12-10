// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { OWNER_PERMISSIONS } from "../test/roleFixtures";
import type {
  AdminMeResponse,
  LibraryPhoto,
  MediaLibraryAccess,
  MediaPhotoDetail,
} from "../types/admin";
import { MediaLibraryView } from "./MediaLibraryView";

afterEach(cleanup);

function photo(id: number, overrides: Partial<LibraryPhoto> = {}): LibraryPhoto {
  return {
    id,
    object_key: `media/2026/synthetic-${id}-large.webp`,
    public_url: null,
    url: `https://media.example.test/${id}-large.webp`,
    thumb_url: `https://media.example.test/${id}-thumb.webp`,
    variants: {
      thumb: `https://media.example.test/${id}-thumb.webp`,
      medium: null,
      large: `https://media.example.test/${id}-large.webp`,
    },
    alt_text: `Synthetic photo ${id}`,
    credit: null,
    focal_point: null,
    width: 100,
    height: 80,
    status: "ready",
    refusal_reason: null,
    license_status: "ambros_official",
    usage_scope: "open_corporate",
    depicts_alcohol_or_tobacco: false,
    needs_supplier_clearance: false,
    shows_minors: false,
    serveable_in_current_mode: true,
    cleared_for_live: true,
    archived_at: null,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

const OWNER_ACCESS: MediaLibraryAccess = {
  view_library: true,
  manage_library: true,
  clear_rights: true,
  can_upload: true,
  upload_slots: [],
  places: [
    { key: "homepage", label: "Homepage" },
    { key: "brand_alcohol", label: "Beer, wine and liquor brand pages" },
  ],
};
const EDITOR_ACCESS: MediaLibraryAccess = { ...OWNER_ACCESS, clear_rights: false };
const VIEWER_ACCESS: MediaLibraryAccess = {
  ...OWNER_ACCESS,
  manage_library: false,
  clear_rights: false,
  can_upload: false,
};
const ISLAND_ACCESS: MediaLibraryAccess = {
  ...VIEWER_ACCESS,
  view_library: false,
  can_upload: true,
  upload_slots: [
    {
      key: "island_hero",
      label: "Island main photo",
      branches: [
        { id: 1, name: "Synthetic Guam" },
        { id: 2, name: "Synthetic Saipan" },
      ],
    },
  ],
};

const ME: AdminMeResponse = {
  staff_user: {
    id: 1,
    clerk_user_id: "user_1",
    email: "owner@example.test",
    full_name: "Synthetic Owner",
    active: true,
    is_owner: true,
    roles: [],
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  } as unknown as AdminMeResponse["staff_user"],
  mfa_required: false,
  mfa_verified: true,
  is_owner: true,
  permitted_sections: ["dashboard", "media", "homepage", "brands"],
  permissions: OWNER_PERMISSIONS,
};

function detail(p: LibraryPhoto, extra: Partial<MediaPhotoDetail> = {}): MediaPhotoDetail {
  return {
    media_asset: p,
    usages: [],
    can_be_used_on: [
      { key: "homepage", label: "Homepage", allowed: true, reasons: [] },
      {
        key: "brand_alcohol",
        label: "Beer, wine and liquor brand pages",
        allowed: false,
        reasons: ["It may show someone under 21."],
      },
    ],
    ...extra,
  };
}

type MediaMocks = Record<
  | "listLibraryPhotos"
  | "getLibraryPhoto"
  | "updateLibraryPhoto"
  | "archiveLibraryPhoto"
  | "startMediaUpload"
  | "sendFileToStorage"
  | "finalizeMediaUpload"
  | "getMediaUpload",
  Mock
>;

function makeApi(
  access: MediaLibraryAccess,
  photos: LibraryPhoto[],
  overrides: Partial<AdminApiClient> = {},
) {
  return {
    listLibraryPhotos: vi.fn().mockResolvedValue({
      media_assets: photos,
      meta: { page: 1, per_page: 24, total: photos.length },
      access,
    }),
    getLibraryPhoto: vi.fn(async (id: number) => detail(photos.find((p) => p.id === id)!)),
    updateLibraryPhoto: vi.fn(async (id: number) => ({
      media_asset: photos.find((p) => p.id === id)!,
    })),
    archiveLibraryPhoto: vi.fn(),
    startMediaUpload: vi.fn().mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "pending",
        refusal_reason: null,
        media_asset_id: null,
      },
      upload: { url: "https://storage.example.test/", fields: { key: "incoming/up-1" } },
    }),
    sendFileToStorage: vi.fn(async (_target, _file, onProgress: (n: number) => void) => {
      onProgress(0.5);
      onProgress(1);
    }),
    finalizeMediaUpload: vi.fn().mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: photo(50, { status: "processing" }),
    }),
    getMediaUpload: vi.fn(),
    ...overrides,
  } as unknown as Omit<AdminApiClient, keyof MediaMocks> & MediaMocks;
}

function renderView(api: AdminApiClient, onNavigate = vi.fn()) {
  render(
    <MediaLibraryView api={api} me={ME} onNavigate={onNavigate} searchDelayMs={0} pollMs={5} />,
  );
  return onNavigate;
}

function answer(question: string, option: string, scope: HTMLElement = document.body) {
  fireEvent.click(
    within(within(scope).getByRole("radiogroup", { name: question })).getByRole("radio", {
      name: option,
    }),
  );
}

function answerAll(scope: HTMLElement, owner = "Not sure") {
  fireEvent.change(within(scope).getByLabelText("Describe the photo for people who can't see it"), {
    target: { value: "Synthetic crew at the dock" },
  });
  answer("Which website is this photo for?", "Ambros", scope);
  answer("Is this an old photo for the history pages?", "No", scope);
  answer("Does this photo show alcohol?", "No", scope);
  answer("Does it show tobacco or vaping?", "No", scope);
  answer("Could anyone in it be under 21?", "No", scope);
  answer("Who owns this photo?", owner, scope);
}

function chooseFile(name = "dock.jpg", type = "image/jpeg") {
  fireEvent.change(screen.getByTestId("photo-file-input"), {
    target: { files: [new File(["synthetic"], name, { type })] },
  });
}

async function openUpload() {
  fireEvent.click(await screen.findByRole("button", { name: "Add a photo" }));
  return screen.getByTestId("media-upload-dialog");
}

describe("MediaLibraryView", () => {
  it("shows a grid with plain status chips and never the storage key", async () => {
    const api = makeApi(OWNER_ACCESS, [
      photo(1),
      photo(2, { cleared_for_live: false, license_status: "needs_rights" }),
      photo(3, { status: "processing", thumb_url: null }),
      photo(4, {
        status: "refused",
        thumb_url: null,
        refusal_reason: "This file isn't a photo we can use. Try a JPG or PNG.",
      }),
    ]);
    renderView(api);
    const grid = await screen.findByTestId("photo-grid");
    const tiles = within(grid).getAllByTestId("photo-tile");
    expect(tiles).toHaveLength(4);
    expect(tiles[0]!.textContent).toContain("Synthetic photo 1");
    expect(tiles[0]!.textContent).toContain("Ready");
    expect(tiles[1]!.textContent).toContain("Not cleared for the live site");
    expect(tiles[2]!.textContent).toContain("Processing");
    expect(tiles[3]!.textContent).toContain("Refused");
    expect(tiles[3]!.textContent).toContain("This file isn't a photo we can use.");
    expect(document.body.textContent).not.toMatch(/media\/2026|open_corporate|needs_rights/);
    expect(api.listLibraryPhotos).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, perPage: 24, status: "current", q: "" }),
    );
  });

  it("filters in plain words and pages with page/per_page", async () => {
    const many = Array.from({ length: 24 }, (_, i) => photo(i + 1));
    const api = makeApi(OWNER_ACCESS, many);
    api.listLibraryPhotos.mockImplementation(async (query: { page?: number }) => ({
      media_assets: many,
      meta: { page: query.page ?? 1, per_page: 24, total: 30 },
      access: OWNER_ACCESS,
    }));
    renderView(api);
    await screen.findByTestId("photo-grid");
    expect(screen.getByText("30 photos, page 1 of 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(api.listLibraryPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })),
    );

    fireEvent.change(screen.getByLabelText("Can be used on…"), { target: { value: "homepage" } });
    await waitFor(() =>
      expect(api.listLibraryPhotos).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, place: "homepage" }),
      ),
    );
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "not_cleared" } });
    fireEvent.click(screen.getByRole("switch", { name: "Shows alcohol" }));
    fireEvent.click(screen.getByRole("switch", { name: "Needs supplier approval" }));
    fireEvent.click(screen.getByRole("switch", { name: "Uploaded by me" }));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "dock" } });
    await waitFor(() =>
      expect(api.listLibraryPhotos).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: "dock",
          status: "not_cleared",
          place: "homepage",
          showsAlcohol: true,
          waitingOnSupplier: true,
          mine: true,
        }),
      ),
    );
  });

  it("uploads straight to storage, shows progress, then waits until the photo is ready", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.getMediaUpload
      .mockResolvedValueOnce({
        media_upload: {
          id: "up-1",
          purpose: "create",
          status: "processing",
          refusal_reason: null,
          media_asset_id: 50,
        },
        media_asset: photo(50, { status: "processing" }),
      })
      .mockResolvedValue({
        media_upload: {
          id: "up-1",
          purpose: "create",
          status: "ready",
          refusal_reason: null,
          media_asset_id: 50,
        },
        media_asset: photo(50),
      });
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));

    expect(await within(dialog).findByText("Getting your photo ready…")).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledWith({
      purpose: "create",
      filename: "dock.jpg",
      contentType: "image/jpeg",
      byteSize: 9,
      slot: undefined,
      branchId: undefined,
      mediaAssetId: undefined,
    });
    expect(api.sendFileToStorage).toHaveBeenCalledWith(
      { url: "https://storage.example.test/", fields: { key: "incoming/up-1" } },
      expect.any(File),
      expect.any(Function),
    );
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith("up-1", {
      alt_text: "Synthetic crew at the dock",
      credit: null,
      license_status: "ambros_official",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      shows_minors: false,
    });
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.getMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.listLibraryPhotos.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows the plain reason when the server refuses the photo", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload.mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "refused",
        refusal_reason: "This file isn't a photo we can use. Try a JPG or PNG.",
        media_asset_id: 50,
      },
      media_asset: photo(50, { status: "refused" }),
    });
    renderView(api);
    const dialog = await openUpload();
    chooseFile("not-a-photo.png", "image/png");
    answerAll(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    const refused = await within(dialog).findByTestId("upload-refused");
    expect(refused.textContent).toContain("This file isn't a photo we can use. Try a JPG or PNG.");
    expect(within(dialog).getByRole("button", { name: "Try another photo" })).toBeTruthy();
  });

  it("checks the answers and the file before sending anything, and refuses tobacco", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    renderView(api);
    const dialog = await openUpload();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Choose a photo first.")).toBeTruthy();
    expect(
      within(dialog).getByText("Describe the photo for someone who can't see it."),
    ).toBeTruthy();

    chooseFile("notes.pdf", "application/pdf");
    expect(within(dialog).getByText("Upload a JPG, PNG, WebP or HEIC photo.")).toBeTruthy();
    chooseFile();
    answerAll(dialog);
    answer("Does it show tobacco or vaping?", "Yes", dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(
      await within(dialog).findByText(
        "We can't use photos that show tobacco or vaping on our websites. Choose a different photo.",
      ),
    ).toBeTruthy();
    expect(api.startMediaUpload).not.toHaveBeenCalled();
  });

  it("keeps the clearing answers for people with the rights permission", async () => {
    const api = makeApi(EDITOR_ACCESS, []);
    renderView(api);
    const dialog = await openUpload();
    const owner = within(dialog).getByRole("radiogroup", { name: "Who owns this photo?" });
    const disabled = (name: string) =>
      (within(owner).getByRole("radio", { name }) as HTMLButtonElement).disabled;
    expect(disabled("Ambros")).toBe(true);
    expect(disabled("We have permission")).toBe(true);
    expect(disabled("Not sure")).toBe(false);
    expect(within(dialog).getByText(/Only the Owner or a marketing lead can choose/)).toBeTruthy();

    chooseFile();
    answerAll(dialog, "Supplier photo – needs their approval");
    api.getMediaUpload.mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "ready",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: photo(50, { cleared_for_live: false }),
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await within(dialog).findByTestId("upload-ready");
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({ license_status: "needs_rights", needs_supplier_clearance: true }),
    );
    expect(within(dialog).getByText(/until the Owner or a marketing lead checks/)).toBeTruthy();
  });

  it("shows the API's plain message when finishing is refused, and reuses the stored file", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 403,
        error: "forbidden",
        code: "media_rights_required",
        message:
          "Only the Owner or a marketing lead can mark a photo as cleared for the live site.",
      }),
    );
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(
      await within(dialog).findByText(
        "Only the Owner or a marketing lead can mark a photo as cleared for the live site.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Your photo is uploaded/)).toBeTruthy();
    answer("Who owns this photo?", "Not sure", dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(api.sendFileToStorage).toHaveBeenCalledTimes(1);
  });

  it("asks staff outside the library where the photo goes, and sends that spot", async () => {
    const api = makeApi(ISLAND_ACCESS, []);
    renderView(api);
    expect(await screen.findByText(/You see the photos you uploaded/)).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Uploaded by me" })).toBeNull();
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    // The one spot they can upload into is chosen for them; the island is theirs to pick.
    expect(
      (within(dialog).getByLabelText("Where will this photo go?") as HTMLSelectElement).value,
    ).toBe("island_hero");
    expect(await within(dialog).findByText("Choose the island.")).toBeTruthy();
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() =>
      expect(api.startMediaUpload).toHaveBeenCalledWith(
        expect.objectContaining({ slot: "island_hero", branchId: 2 }),
      ),
    );
  });

  it("is read-only for people who can only look", async () => {
    const api = makeApi(VIEWER_ACCESS, [photo(1)]);
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    await within(panel).findByText("Can be used on");
    expect(screen.queryByRole("button", { name: "Add a photo" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Archive" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Replace photo" })).toBeNull();
    expect(within(panel).queryByRole("slider", { name: "Focus point" })).toBeNull();
    expect(within(panel).getByText("Who owns it")).toBeTruthy();
  });

  it("shows where a photo can be used and where it is used, with links", async () => {
    const p = photo(1);
    const api = makeApi(OWNER_ACCESS, [p], {
      getLibraryPhoto: vi.fn().mockResolvedValue(
        detail(p, {
          usages: [
            {
              slot: "homepage",
              label: "Homepage: team photo",
              section: "homepage",
              record_type: "SiteSetting",
              record_id: 1,
              allowed: true,
            },
            {
              slot: "reward_item",
              label: "Rewards item: Synthetic Cap (photo)",
              section: "rewards_shop",
              record_type: "RewardItem",
              record_id: 3,
              allowed: true,
            },
          ],
        }),
      ),
    });
    const onNavigate = renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    expect(await within(panel).findByText("It may show someone under 21.")).toBeTruthy();
    // A screen this person can't open is plain text, not a link.
    expect(
      within(panel).queryByRole("link", { name: "Rewards item: Synthetic Cap (photo)" }),
    ).toBeNull();
    fireEvent.click(within(panel).getByRole("link", { name: "Homepage: team photo" }));
    expect(onNavigate).toHaveBeenCalledWith("homepage");
  });

  it("shows the guard's message naming the place when a change would break it", async () => {
    const p = photo(1);
    const api = makeApi(OWNER_ACCESS, [p], {
      updateLibraryPhoto: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message:
            "Homepage: team photo uses this photo, and it shows alcohol or tobacco. Choose a different photo there first.",
        }),
      ),
    });
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    await within(panel).findByText("About the photo");
    answer("Does this photo show alcohol?", "Yes", panel);
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    expect(
      await within(panel).findByText(
        "Homepage: team photo uses this photo, and it shows alcohol or tobacco. Choose a different photo there first.",
      ),
    ).toBeTruthy();
    expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, {
      usage_scope: "gated_alcohol",
      depicts_alcohol_or_tobacco: true,
    });
  });

  it("refuses to archive a photo in use, naming the places", async () => {
    const p = photo(1);
    const api = makeApi(OWNER_ACCESS, [p], {
      archiveLibraryPhoto: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 409,
          error: "conflict",
          code: "media_in_use",
          message:
            "This photo is still used in one place: Homepage: team photo. Choose a different photo there first, then archive it.",
        }),
      ),
    });
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    fireEvent.click(await within(panel).findByRole("button", { name: "Archive" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Archive this photo?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Archive" }));
    expect(
      await within(confirm).findByText(
        "This photo is still used in one place: Homepage: team photo. Choose a different photo there first, then archive it.",
      ),
    ).toBeTruthy();
  });

  it("only lets the rights holders replace a photo that's cleared for the live site", async () => {
    const api = makeApi(EDITOR_ACCESS, [photo(1)]);
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    const replace = await within(panel).findByRole("button", { name: "Replace photo" });
    expect((replace as HTMLButtonElement).disabled).toBe(true);
    expect(
      within(panel).getByText(
        "This photo is cleared for the live site, so only the Owner or a marketing lead can replace it.",
      ),
    ).toBeTruthy();
  });

  it("replaces a photo through the same upload flow", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.getMediaUpload.mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "replace",
        status: "ready",
        refusal_reason: null,
        media_asset_id: 1,
      },
      media_asset: photo(1),
    });
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    fireEvent.click(await within(panel).findByRole("button", { name: "Replace photo" }));
    const dialog = await screen.findByTestId("media-upload-dialog");
    expect(within(dialog).getByRole("heading", { name: "Replace photo" })).toBeTruthy();
    chooseFile("new-dock.jpg");
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace photo" }));
    expect(await within(dialog).findByText(/It now shows everywhere the old one did/)).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "replace", mediaAssetId: 1 }),
    );
    // Answers nobody changed aren't sent again.
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith("up-1", {});
  });

  it("sets the focus point with a click", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    const area = await within(panel).findByRole("slider", { name: "Focus point" });
    area.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 200,
        height: 100,
        right: 200,
        bottom: 100,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    fireEvent.click(area, { clientX: 50, clientY: 25 });
    fireEvent.click(within(panel).getByRole("button", { name: "Save focus point" }));
    await waitFor(() =>
      expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, { focal_point: "25% 25%" }),
    );
  });
});
