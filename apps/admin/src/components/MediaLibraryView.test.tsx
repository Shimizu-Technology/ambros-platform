// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { nextPollDelay } from "../lib/mediaAnswers";
import { lockScroll, scrollLockCount, unlockScroll } from "../ui";
import { AdminApiError, UPLOAD_ABORTED_CODE, type AdminApiClient } from "../lib/api";
import { OWNER_PERMISSIONS } from "../test/roleFixtures";
import type {
  AdminMeResponse,
  LibraryPhoto,
  MediaLibraryAccess,
  MediaUploadPollResponse,
  MediaUploadStartResponse,
  MediaPhotoDetail,
} from "../types/admin";
import { MediaLibraryView } from "./MediaLibraryView";
import { MediaUploadDialog } from "./MediaUploadDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
});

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
    checkMediaUpload: vi.fn().mockResolvedValue({ slot: "", conflicts: [] }),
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
  answer("Are there people in the photo?", "Yes", scope);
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
    expect(api.startMediaUpload).toHaveBeenCalledWith(
      {
        purpose: "create",
        filename: "dock.jpg",
        contentType: "image/jpeg",
        byteSize: 9,
        slot: undefined,
        branchId: undefined,
        mediaAssetId: undefined,
      },
      expect.any(AbortSignal),
    );
    expect(api.sendFileToStorage).toHaveBeenCalledWith(
      { url: "https://storage.example.test/", fields: { key: "incoming/up-1" } },
      expect.any(File),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      {
        alt_text: "Synthetic crew at the dock",
        credit: null,
        license_status: "ambros_official",
        usage_scope: "open_corporate",
        depicts_alcohol_or_tobacco: false,
        needs_supplier_clearance: false,
        shows_minors: false,
      },
      expect.objectContaining({ keepInPhotos: false }),
    );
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
      expect.anything(),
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
        expect.any(AbortSignal),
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
      expect.any(AbortSignal),
    );
    // Answers nobody changed aren't sent again.
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith("up-1", {}, expect.anything());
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

const PROCESSING = {
  media_upload: {
    id: "up-1",
    purpose: "create",
    status: "processing",
    refusal_reason: null,
    media_asset_id: 50,
  },
  media_asset: photo(50, { status: "processing" }),
};
const READY = {
  media_upload: {
    id: "up-1",
    purpose: "create",
    status: "ready",
    refusal_reason: null,
    media_asset_id: 50,
  },
  media_asset: photo(50),
};

/** A storage POST that waits until the test lets it go, or rejects when its signal fires. */
function heldStorage() {
  const held: { signal?: AbortSignal; release: () => void; progress: (n: number) => void } = {
    release: () => {},
    progress: () => {},
  };
  const fn = vi.fn(
    (_target: unknown, _file: File, onProgress: (n: number) => void, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        held.signal = signal;
        held.progress = onProgress;
        held.release = resolve;
        signal?.addEventListener("abort", () =>
          reject(
            new AdminApiError({
              status: 0,
              error: "upload_failed",
              code: UPLOAD_ABORTED_CODE,
              message: "The upload was stopped. Nothing was saved.",
            }),
          ),
        );
      }),
  );
  return { fn, held };
}

function rightsError() {
  return new AdminApiError({
    status: 403,
    error: "forbidden",
    code: "media_rights_required",
    message: "Only the Owner or a marketing lead can mark a photo as cleared for the live site.",
  });
}

async function startUpload(api: AdminApiClient, owner = "Not sure") {
  renderView(api);
  const dialog = await openUpload();
  chooseFile();
  answerAll(dialog, owner);
  fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
  return dialog;
}

describe("MediaLibraryView upload flow (review fixes)", () => {
  it("shows the percentage in the button while sending", async () => {
    const { fn, held } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    const dialog = await startUpload(api);
    await waitFor(() => expect(fn).toHaveBeenCalled());
    held.progress(0.42);
    expect(await within(dialog).findByRole("button", { name: /Uploading… 42%/ })).toBeTruthy();
  });

  it("cancels an upload in flight, returns to the form, then uploads again", async () => {
    const { fn } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    const dialog = await startUpload(api);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    const cancel = within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    fireEvent.click(cancel);
    expect(
      await within(dialog).findByText("The upload was stopped. Nothing was saved."),
    ).toBeTruthy();
    expect(fn.mock.calls[0]![3]!.aborted).toBe(true);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    // Still open, answers kept: pressing Upload again starts a fresh upload.
    api.sendFileToStorage.mockImplementation(async () => {});
    api.getMediaUpload.mockResolvedValue(READY);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("stops the upload when Escape closes the dialog", async () => {
    const { fn } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    const dialog = await startUpload(api);
    await waitFor(() => expect(fn).toHaveBeenCalled());
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    expect(dialog.isConnected).toBe(false);
    expect(fn.mock.calls[0]![3]!.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("never finishes an upload after the screen is gone", async () => {
    // A storage POST that ignores the signal, to prove the dialog bails out on its own.
    let release = () => {};
    let signal: AbortSignal | undefined;
    const api = makeApi(OWNER_ACCESS, [], {
      sendFileToStorage: vi.fn(
        (_t: unknown, _f: File, _p: unknown, s?: AbortSignal) =>
          new Promise<void>((resolve) => {
            signal = s;
            release = resolve;
          }),
      ),
    });
    const { unmount } = render(
      <MediaLibraryView api={api} me={ME} onNavigate={vi.fn()} searchDelayMs={0} pollMs={5} />,
    );
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.sendFileToStorage).toHaveBeenCalled());
    unmount();
    expect(signal!.aborted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("checks the status less often the longer it takes", async () => {
    expect([5, 8, 12, 18].map((d) => nextPollDelay(d, 15))).toEqual([8, 12, 15, 15]);
    const timeout = vi.spyOn(window, "setTimeout");
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload
      .mockResolvedValueOnce(PROCESSING)
      .mockResolvedValueOnce(PROCESSING)
      .mockResolvedValue(READY);
    const dialog = await startUpload(api);
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    const delays = timeout.mock.calls
      .map((call) => call[1])
      .filter((d) => d === 5 || d === 8 || d === 12);
    expect(delays).toEqual([5, 8, 12]);
  });

  it("stops checking at once when access is refused, with a clear message", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload.mockRejectedValue(
      new AdminApiError({
        status: 404,
        error: "not_found",
        code: "media_upload_not_found",
        message: "That upload doesn't exist.",
      }),
    );
    const dialog = await startUpload(api);
    expect(await within(dialog).findByText("That upload doesn't exist.")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(api.getMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("reports connection trouble after a few tries instead of waiting forever", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload.mockRejectedValue(new TypeError("Failed to fetch"));
    const dialog = await startUpload(api);
    expect(
      await within(dialog).findByText(/We couldn't reach the server/, undefined, { timeout: 3000 }),
    ).toBeTruthy();
    expect(api.getMediaUpload).toHaveBeenCalledTimes(5);
  });

  it("stops checking once the screen is gone", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload.mockResolvedValue(PROCESSING);
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.getMediaUpload).toHaveBeenCalled());
    cleanup();
    const calls = api.getMediaUpload.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(api.getMediaUpload.mock.calls.length).toBe(calls);
  });

  it("uploads again when the stored file is gone", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "upload_missing",
        message: "We didn't receive the file. Try uploading it again.",
      }),
    );
    api.getMediaUpload.mockResolvedValue(READY);
    const dialog = await startUpload(api);
    expect(
      await within(dialog).findByText("We didn't receive the file. Try uploading it again."),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/Your photo is uploaded/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
  });

  it("uploads again once the stored file's time is up", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.startMediaUpload.mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "pending",
        refusal_reason: null,
        media_asset_id: null,
        expires_at: new Date(Date.now() - 1000).toISOString(),
      },
      upload: { url: "https://storage.example.test/", fields: {} },
    });
    api.finalizeMediaUpload.mockRejectedValueOnce(rightsError());
    api.getMediaUpload.mockResolvedValue(READY);
    const dialog = await startUpload(api, "Ambros");
    await within(dialog).findByText(/Only the Owner or a marketing lead can mark/);
    answer("Who owns this photo?", "Not sure", dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
  });

  it("uploads again when the spot or island changes", async () => {
    const access: MediaLibraryAccess = {
      ...ISLAND_ACCESS,
      upload_slots: [...ISLAND_ACCESS.upload_slots, { key: "homepage", label: "Homepage" }],
    };
    const api = makeApi(access, []);
    api.finalizeMediaUpload.mockRejectedValueOnce(rightsError());
    api.getMediaUpload.mockResolvedValue(READY);
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("Where will this photo go?"), {
      target: { value: "island_hero" },
    });
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await within(dialog).findByText(/Your photo is uploaded/);
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "2" } });
    expect(within(dialog).queryByText(/Your photo is uploaded/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.startMediaUpload).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "island_hero", branchId: 2 }),
      expect.any(AbortSignal),
    );
  });

  it("falls back to a note when the browser can't preview the photo (iPhone HEIC)", async () => {
    Object.defineProperty(URL, "createObjectURL", {
      value: () => "blob:synthetic",
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", { value: () => {}, configurable: true });
    const api = makeApi(OWNER_ACCESS, []);
    renderView(api);
    const dialog = await openUpload();
    chooseFile("IMG_1.HEIC", "");
    const preview = within(dialog).getByAltText("The photo you chose");
    fireEvent.error(preview);
    expect(within(dialog).getByText("Preview will appear after upload.")).toBeTruthy();
    expect(within(dialog).queryByAltText("The photo you chose")).toBeNull();
  });

  it("doesn't reload (and wipe edits in) another photo's panel when an upload finishes", async () => {
    let ready = false;
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.getMediaUpload.mockImplementation(async () => (ready ? READY : PROCESSING));
    const dialog = await startUpload(api);
    await within(dialog).findByText("Getting your photo ready…");
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    const alt = (await within(panel).findByLabelText(
      "Describe the photo for people who can't see it",
    )) as HTMLTextAreaElement;
    fireEvent.change(alt, { target: { value: "Synthetic edit in progress" } });
    const listCalls = api.listLibraryPhotos.mock.calls.length;
    ready = true;
    await waitFor(() => expect(api.listLibraryPhotos.mock.calls.length).toBeGreaterThan(listCalls));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.getLibraryPhoto).toHaveBeenCalledTimes(1);
    expect(
      (
        within(panel).getByLabelText(
          "Describe the photo for people who can't see it",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Synthetic edit in progress");
  });
});

describe("MediaDetailDialog (review fixes)", () => {
  function focusArea(panel: HTMLElement) {
    const area = within(panel).getByRole("slider", { name: "Focus point" });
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
    return area;
  }

  async function openPhoto(api: AdminApiClient, onNavigate = vi.fn()) {
    renderView(api, onNavigate);
    fireEvent.click((await screen.findAllByTestId("photo-tile"))[0]!);
    const panel = await screen.findByTestId("media-detail-dialog");
    await within(panel).findByRole("slider", { name: "Focus point" });
    return panel;
  }

  it("saves a moved focus point along with the answers", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    const panel = await openPhoto(api);
    fireEvent.click(focusArea(panel), { clientX: 50, clientY: 25 });
    fireEvent.change(
      within(panel).getByLabelText("Describe the photo for people who can't see it"),
      {
        target: { value: "Synthetic wider view" },
      },
    );
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, {
        alt_text: "Synthetic wider view",
        focal_point: "25% 25%",
      }),
    );
  });

  it("saves the focus point alone without resetting answers being edited", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.updateLibraryPhoto.mockResolvedValue({ media_asset: photo(1, { focal_point: "25% 25%" }) });
    const panel = await openPhoto(api);
    fireEvent.change(
      within(panel).getByLabelText("Describe the photo for people who can't see it"),
      {
        target: { value: "Synthetic unsaved words" },
      },
    );
    fireEvent.click(focusArea(panel), { clientX: 50, clientY: 25 });
    fireEvent.click(within(panel).getByRole("button", { name: "Save focus point" }));
    await waitFor(() =>
      expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, { focal_point: "25% 25%" }),
    );
    await waitFor(() =>
      expect(
        (within(panel).getByRole("button", { name: "Save focus point" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    expect(api.getLibraryPhoto).toHaveBeenCalledTimes(1);
    expect(
      (
        within(panel).getByLabelText(
          "Describe the photo for people who can't see it",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Synthetic unsaved words");
  });

  it("moves the focus point with the arrow keys", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    const panel = await openPhoto(api);
    const area = focusArea(panel);
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.keyDown(area, { key: "ArrowDown" });
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    expect(area.getAttribute("aria-valuetext")).toBe("55% across, 55% down");
    fireEvent.click(within(panel).getByRole("button", { name: "Save focus point" }));
    await waitFor(() =>
      expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, { focal_point: "55% 55%" }),
    );
  });

  it("ignores a slow answer for a photo that's no longer open", async () => {
    let releaseFirst: (detail: MediaPhotoDetail) => void = () => {};
    const photos = [photo(2), photo(1)];
    const api = makeApi(OWNER_ACCESS, photos, {
      getLibraryPhoto: vi.fn((id: number) =>
        id === 1
          ? new Promise<MediaPhotoDetail>((resolve) => {
              releaseFirst = resolve;
            })
          : Promise.resolve(detail(photos[0]!)),
      ),
    });
    renderView(api);
    const tiles = await screen.findAllByTestId("photo-tile");
    fireEvent.click(tiles[1]!); // photo 1, slow
    const panel = await screen.findByTestId("media-detail-dialog");
    fireEvent.click(within(panel).getAllByRole("button", { name: "Close" }).at(-1)!);
    fireEvent.click(tiles[0]!); // photo 2
    const second = await screen.findByTestId("media-detail-dialog");
    const alt = (await within(second).findByLabelText(
      "Describe the photo for people who can't see it",
    )) as HTMLTextAreaElement;
    expect(alt.value).toBe("Synthetic photo 2");
    releaseFirst(detail(photos[1]!));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      (
        within(second).getByLabelText(
          "Describe the photo for people who can't see it",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Synthetic photo 2");
  });

  it("leaves the new screen at its top after a “Where it's used” link", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 500, configurable: true });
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
          ],
        }),
      ),
    });
    const onNavigate = vi.fn();
    const panel = await openPhoto(api, onNavigate);
    // The dialog pinned the page, which now reports scrollY 0.
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    fireEvent.click(within(panel).getByRole("link", { name: "Homepage: team photo" }));
    expect(onNavigate).toHaveBeenCalledWith("homepage");
    await waitFor(() => expect(screen.queryByTestId("media-detail-dialog")).toBeNull());
    expect(scrollTo).not.toHaveBeenCalledWith(0, 500);
    // The lock helpers still work for the next dialog.
    lockScroll();
    unlockScroll();
  });
  it("doesn't leave the focus point stuck saving when Save changes reloads the same photo", async () => {
    let settle: (value: { media_asset: LibraryPhoto }) => void = () => undefined;
    const focal = {
      promise: new Promise<{ media_asset: LibraryPhoto }>((resolve) => (settle = resolve)),
      resolve: (value: { media_asset: LibraryPhoto }) => settle(value),
    };
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.updateLibraryPhoto
      .mockImplementationOnce(() => focal.promise)
      .mockResolvedValue({ media_asset: photo(1) });
    const panel = await openPhoto(api);
    fireEvent.click(focusArea(panel), { clientX: 50, clientY: 25 });
    fireEvent.click(within(panel).getByRole("button", { name: "Save focus point" }));
    fireEvent.change(
      within(panel).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic newer words" } },
    );
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.getLibraryPhoto).toHaveBeenCalledTimes(2));
    focal.resolve({ media_asset: photo(1, { focal_point: "25% 25%" }) });
    await waitFor(() =>
      expect(within(panel).queryByRole("button", { name: "Saving…" })).toBeNull(),
    );
    expect(within(panel).getByRole("button", { name: "Save focus point" })).toBeTruthy();
  });
});

describe("MediaUploadDialog session state (re-review fixes)", () => {
  /** A promise the test settles by hand. */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const STARTED: MediaUploadStartResponse = {
    media_upload: {
      id: "up-1",
      purpose: "create",
      status: "pending",
      refusal_reason: null,
      media_asset_id: null,
    },
    upload: { url: "https://storage.example.test/", fields: {} },
  };

  it("returns to the form when Cancel is pressed while the upload is still being set up", async () => {
    const start = deferred<MediaUploadStartResponse>();
    const api = makeApi(OWNER_ACCESS, [], { startMediaUpload: vi.fn(() => start.promise) });
    const dialog = await startUpload(api);
    await waitFor(() => expect(api.startMediaUpload).toHaveBeenCalled());
    expect(api.startMediaUpload.mock.calls[0]![1]).toBeInstanceOf(AbortSignal);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(api.startMediaUpload.mock.calls[0]![1].aborted).toBe(true);
    // The API answers anyway (a request that ignored the signal).
    start.resolve(STARTED);
    expect(
      await within(dialog).findByText("The upload was stopped. Nothing was saved."),
    ).toBeTruthy();
    const upload = within(dialog).getByRole("button", {
      name: "Upload photo",
    }) as HTMLButtonElement;
    expect(upload.disabled).toBe(false);
    expect(api.sendFileToStorage).not.toHaveBeenCalled();
  });

  it("returns to the form when Cancel lands just as the file finishes sending", async () => {
    const send = deferred<void>();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: vi.fn(() => send.promise) });
    const dialog = await startUpload(api);
    await waitFor(() => expect(api.sendFileToStorage).toHaveBeenCalled());
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    send.resolve(); // storage finished before it heard the abort
    expect(
      await within(dialog).findByText("The upload was stopped. Nothing was saved."),
    ).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Upload photo" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("stays open while the answers are with the server, even on Escape", async () => {
    const finalize = deferred<MediaUploadPollResponse>();
    const api = makeApi(OWNER_ACCESS, [], { finalizeMediaUpload: vi.fn(() => finalize.promise) });
    api.getMediaUpload.mockResolvedValue(READY);
    const dialog = await startUpload(api);
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalled());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("media-upload-dialog")).toBe(dialog);
    finalize.resolve(PROCESSING as MediaUploadPollResponse);
    expect(await within(dialog).findByText("Your photo is ready.")).toBeTruthy();
  });

  it("uploads again after it was closed while the answers were still with the server", async () => {
    const finalize = deferred<MediaUploadPollResponse>();
    const second = deferred<MediaUploadPollResponse>();
    const api = makeApi(OWNER_ACCESS, [], {
      finalizeMediaUpload: vi
        .fn()
        .mockImplementationOnce(() => finalize.promise)
        .mockImplementationOnce(() => second.promise),
    });
    api.getMediaUpload.mockResolvedValue(READY);
    const dialog = (open: boolean) => (
      <MediaUploadDialog
        api={api}
        open={open}
        onClose={() => undefined}
        access={OWNER_ACCESS}
        onFinished={() => undefined}
        pollMs={5}
      />
    );
    const { rerender } = render(dialog(true));
    let shown = screen.getByTestId("media-upload-dialog");
    chooseFile();
    answerAll(shown);
    fireEvent.click(within(shown).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1));
    // The screen closes it (the person left) while finalize hasn't answered, then opens it again.
    rerender(dialog(false));
    rerender(dialog(true));
    shown = await screen.findByTestId("media-upload-dialog");
    chooseFile("pier.jpg");
    answerAll(shown);
    fireEvent.click(within(shown).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.startMediaUpload).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    // The first finalize answers late, while the second is still out: the new upload keeps its
    // own state ("Sending answers…"), then finishes on its own answer.
    finalize.resolve(PROCESSING as MediaUploadPollResponse);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(shown).getByRole("button", { name: /Sending answers/ })).toBeTruthy();
    expect(within(shown).queryByText("Getting your photo ready…")).toBeNull();
    second.resolve(PROCESSING as MediaUploadPollResponse);
    expect(await within(shown).findByText("Your photo is ready.")).toBeTruthy();
    expect(api.getMediaUpload).toHaveBeenCalledWith("up-1");
  });

  it("keeps a request from an earlier opening out of the next one", async () => {
    const start = deferred<MediaUploadStartResponse>();
    const api = makeApi(OWNER_ACCESS, [], { startMediaUpload: vi.fn(() => start.promise) });
    await startUpload(api);
    await waitFor(() => expect(api.startMediaUpload).toHaveBeenCalled());
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    const reopened = await openUpload();
    start.reject(new TypeError("Failed to fetch"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(reopened).queryByText("The upload was stopped. Nothing was saved.")).toBeNull();
    expect(within(reopened).queryByRole("alert")).toBeNull();
    expect(
      (within(reopened).getByRole("button", { name: "Upload photo" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("never puts a slow focus point save on the photo opened since", async () => {
    const save = deferred<{ media_asset: LibraryPhoto }>();
    const photos = [photo(2), photo(1)];
    const api = makeApi(OWNER_ACCESS, photos, { updateLibraryPhoto: vi.fn(() => save.promise) });
    renderView(api);
    const tiles = await screen.findAllByTestId("photo-tile");
    fireEvent.click(tiles[1]!); // photo 1
    let panel = await screen.findByTestId("media-detail-dialog");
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
    fireEvent.click(within(panel).getAllByRole("button", { name: "Close" }).at(-1)!);
    fireEvent.click(tiles[0]!); // photo 2
    panel = await screen.findByTestId("media-detail-dialog");
    const second = await within(panel).findByRole("slider", { name: "Focus point" });
    expect(second.getAttribute("aria-valuetext")).toBe("50% across, 50% down");
    save.resolve({ media_asset: photo(1, { focal_point: "25% 25%" }) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      within(panel).getByRole("slider", { name: "Focus point" }).getAttribute("aria-valuetext"),
    ).toBe("50% across, 50% down");
    expect(
      (within(panel).getByRole("button", { name: "Save focus point" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
