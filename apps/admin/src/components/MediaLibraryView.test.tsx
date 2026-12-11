// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { lockScroll, scrollLockCount, unlockScroll } from "../ui";
import { AdminApiError, UPLOAD_ABORTED_CODE, type AdminApiClient } from "../lib/api";
import { OWNER_PERMISSIONS } from "../test/roleFixtures";
import type {
  AdminMeResponse,
  LibraryPhoto,
  MediaLibraryAccess,
  MediaUploadPollResponse,
  MediaPhotoDetail,
} from "../types/admin";
import { MediaLibraryView } from "./MediaLibraryView";
import { UploadQueueProvider } from "./UploadQueueProvider";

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
  const api = {
    listLibraryPhotos: vi.fn().mockResolvedValue({
      media_assets: photos,
      meta: { page: 1, per_page: 24, total: photos.length },
      access,
    }),
    getLibraryPhoto: vi.fn(async (id: number) => detail(photos.find((p) => p.id === id)!)),
    getMediaApprovalQueue: vi.fn().mockResolvedValue({ waiting: 0, on_records: 0 }),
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
  // The upload tray asks about every photo in one request; here it reads each from getMediaUpload.
  (api as unknown as { getMediaUploads: AdminApiClient["getMediaUploads"] }).getMediaUploads =
    vi.fn(async (ids: string[]) => ({
      media_uploads: await Promise.all(
        ids.map((id) => api.getMediaUpload(id) as Promise<MediaUploadPollResponse>),
      ),
    }));
  return api;
}

/** The photo as chosen: jsdom can't open pictures, so nothing is shrunk here. */
const sendAsChosen = async (file: File, contentType: string) => ({
  file,
  contentType,
  shrunk: false,
});

/** The Photos screen inside the admin's upload tray, as the shell shows it. */
function renderView(api: AdminApiClient, onNavigate = vi.fn(), onOpenPhoto = vi.fn()) {
  render(
    <UploadQueueProvider
      api={api}
      onOpenPhoto={onOpenPhoto}
      pollMs={5}
      maxPollMs={5}
      prepare={sendAsChosen}
      checkDelayMs={0}
    >
      <MediaLibraryView api={api} me={ME} onNavigate={onNavigate} searchDelayMs={0} />
    </UploadQueueProvider>,
  );
  return onNavigate;
}

function trayRow() {
  return within(screen.getByTestId("upload-tray")).getByTestId("upload-row");
}

async function rowStatus(status: string) {
  await waitFor(() => expect(trayRow().getAttribute("data-status")).toBe(status));
  return trayRow();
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
  fireEvent.click(await screen.findByRole("button", { name: "Add photos" }));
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
    expect(tiles[1]!.textContent).toContain("Waiting for approval");
    expect(tiles[2]!.textContent).toContain("Processing");
    expect(tiles[3]!.textContent).toContain("Refused");
    expect(tiles[3]!.textContent).toContain("This file isn't a photo we can use.");
    expect(document.body.textContent).not.toMatch(/media\/2026|open_corporate|needs_rights/);
    expect(api.listLibraryPhotos).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, perPage: 24, status: "current", q: "" }),
    );
  });

  // Slice M-Rights: the approval queue.
  it("says how many photos wait for approval, and shows them on request", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)], {
      getMediaApprovalQueue: vi.fn().mockResolvedValue({ waiting: 3, on_records: 1 }),
    });
    renderView(api);
    const note = await screen.findByTestId("media-approval-queue");
    expect(note.textContent).toContain("3 photos are waiting for approval.");
    expect(note.textContent).toContain("1 of them is on a record that stays hidden");
    expect(note.textContent).toContain("Open one to approve it.");
    fireEvent.click(within(note).getByRole("button", { name: "Show them" }));
    await waitFor(() =>
      expect(api.listLibraryPhotos).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "not_cleared", page: 1 }),
      ),
    );
    expect(screen.queryByTestId("media-approval-queue")).toBeNull();
  });

  it("shows a recorded supplier approval and what waits for approval in the photo's panel", async () => {
    const approved = photo(1, {
      supplier_approved_at: "2026-12-12T02:00:00Z",
      supplier_approved_by: "Synthetic Lead",
      supplier_approval_note: "Supplier email",
    });
    const waiting = photo(2, { cleared_for_live: false, waiting_for_approval: true });
    const api = makeApi(EDITOR_ACCESS, [approved, waiting]);
    renderView(api);
    const tiles = within(await screen.findByTestId("photo-grid")).getAllByTestId("photo-tile");
    fireEvent.click(tiles[0]!);
    const line = await screen.findByTestId("photo-supplier-approval");
    expect(line.textContent).toBe(
      "The supplier approved it on 12 Dec 2026 (recorded by Synthetic Lead). How: Supplier email",
    );
    const panel = screen.getByTestId("media-detail-dialog");
    fireEvent.click(within(panel).getAllByRole("button", { name: "Close" }).at(-1)!);
    await waitFor(() => expect(screen.queryByTestId("photo-supplier-approval")).toBeNull());
    fireEvent.click(tiles[1]!);
    const banner = await screen.findByTestId("photo-waiting-for-approval");
    expect(banner.textContent).toContain("until the Owner or a marketing lead approves it");
  });

  // Neon review: a rights holder's decision stays theirs.
  it("locks a recorded supplier approval for staff without the rights permission", async () => {
    const approved = photo(1, {
      license_status: "licensed",
      supplier_approved_at: "2026-12-12T02:00:00Z",
      supplier_approval_note: "Supplier email",
    });
    const api = makeApi(EDITOR_ACCESS, [approved]);
    renderView(api);
    fireEvent.click(
      within(await screen.findByTestId("photo-grid")).getAllByTestId("photo-tile")[0]!,
    );
    const panel = await screen.findByTestId("media-detail-dialog");
    const owner = await within(panel).findByRole("radiogroup", { name: "Who owns this photo?" });
    const radios = within(owner).getAllByRole("radio") as HTMLButtonElement[];
    expect(radios.filter((radio) => !radio.disabled).map((radio) => radio.textContent)).toEqual([
      "Supplier photo, approved",
    ]);
    expect((within(panel).getByTestId("approval-note") as HTMLInputElement).disabled).toBe(true);
    expect(within(panel).getByText(/Only they can change who owns this photo/)).toBeTruthy();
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

  it("starts sending as soon as a photo is chosen, and the answers finish it in the tray", async () => {
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.getMediaUpload.mockResolvedValueOnce(PROCESSING).mockResolvedValue(READY);
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    // On its way before any question is answered (slice M-Q1).
    await waitFor(() =>
      expect(api.startMediaUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose: "create",
          filename: "dock.jpg",
          contentType: "image/jpeg",
          byteSize: 9,
          slot: undefined,
          mediaAssetId: undefined,
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(api.sendFileToStorage).toHaveBeenCalledWith(
      { url: "https://storage.example.test/", fields: { key: "incoming/up-1" } },
      expect.any(File),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    // One progress area: the tray, never the dialog.
    expect(within(dialog).queryByRole("progressbar")).toBeNull();
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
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
    await rowStatus("ready");
    expect(screen.getByTestId("upload-tray-notice").textContent).toContain("Your photo is ready.");
    expect(api.listLibraryPhotos.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows the plain reason in the tray when the server refuses the photo", async () => {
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
    const row = await rowStatus("failed");
    expect(row.textContent).toContain("This file isn't a photo we can use. Try a JPG or PNG.");
    // The same file would be refused again: no Retry.
    expect(within(row).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("checks the answers and the file before finishing anything, and refuses tobacco", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    renderView(api);
    const dialog = await openUpload();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(await within(dialog).findByText("Choose at least one photo first.")).toBeTruthy();
    expect(
      within(dialog).getByText("Describe the photo for someone who can't see it."),
    ).toBeTruthy();

    chooseFile("notes.pdf", "application/pdf");
    expect(within(dialog).getByText("Upload a JPG, PNG, WebP or HEIC photo.")).toBeTruthy();
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    chooseFile();
    answerAll(dialog);
    answer("Does it show tobacco or vaping?", "Yes", dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    expect(
      await within(dialog).findByText(
        "We can't use photos that show tobacco or vaping on our websites. Choose a different photo.",
      ),
    ).toBeTruthy();
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("keeps the clearing answers for people with the rights permission", async () => {
    const api = makeApi(EDITOR_ACCESS, []);
    renderView(api);
    const dialog = await openUpload();
    const owner = within(dialog).getByRole("radiogroup", { name: "Who owns this photo?" });
    const disabled = (name: string) =>
      (within(owner).getByRole("radio", { name }) as HTMLButtonElement).disabled;
    // Staff mark Ambros's own photos themselves (slice M-Rights); someone else's need the rights.
    expect(disabled("Ambros")).toBe(false);
    expect(disabled("We have permission")).toBe(true);
    expect(disabled("Supplier photo, approved")).toBe(true);
    expect(disabled("Not sure")).toBe(false);
    expect(within(dialog).getByText(/Only the Owner or a marketing lead can choose/)).toBeTruthy();

    chooseFile();
    answerAll(dialog, "Supplier photo – needs their approval");
    api.getMediaUpload.mockResolvedValue(READY);
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await rowStatus("ready");
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({ license_status: "needs_rights", needs_supplier_clearance: true }),
      expect.anything(),
    );
  });

  it("shows the API's plain refusal with no Retry, which couldn't help", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.finalizeMediaUpload.mockRejectedValueOnce(rightsError());
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    const row = await rowStatus("failed");
    expect(row.textContent).toContain(
      "Only the Owner or a marketing lead can mark a photo as cleared for the live site.",
    );
    expect(within(row).queryByRole("button", { name: "Retry" })).toBeNull();
    // A refusal never sends the photo again.
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("offers Retry after connection trouble, and Retry reuses the stored file", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 0,
        error: "unavailable",
        code: "api_unreachable",
        message: "You appear to be offline. Check your connection and try again.",
      }),
    );
    api.getMediaUpload.mockResolvedValue(READY);
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    const row = await rowStatus("failed");
    expect(row.textContent).toContain("You appear to be offline.");
    fireEvent.click(within(row).getByRole("button", { name: "Retry" }));
    await rowStatus("ready");
    expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(api.sendFileToStorage).toHaveBeenCalledTimes(1);
  });
  it("asks staff outside the library where the photo goes, and sends it there once chosen", async () => {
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
    // An upload is fixed to its spot when it starts: it waits for the island.
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "2" } });
    await waitFor(() =>
      expect(api.startMediaUpload).toHaveBeenCalledWith(
        expect.objectContaining({ slot: "island_hero", branchId: 2 }),
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1));
  });

  it("is read-only for people who can only look", async () => {
    const api = makeApi(VIEWER_ACCESS, [photo(1)]);
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    await within(panel).findByText("Can be used on");
    expect(screen.queryByRole("button", { name: "Add photos" })).toBeNull();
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
    // One photo replaces one photo.
    expect((within(dialog).getByTestId("photo-file-input") as HTMLInputElement).multiple).toBe(
      false,
    );
    chooseFile("new-dock.jpg");
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace photo" }));
    await rowStatus("ready");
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

describe("MediaLibraryView upload tray (slice M-Q1)", () => {
  it("shows the percentage in the tray only, while sending", async () => {
    const { fn, held } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    await waitFor(() => expect(fn).toHaveBeenCalled());
    act(() => held.progress(0.42));
    const bar = within(screen.getByTestId("upload-tray")).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(within(dialog).queryByRole("progressbar")).toBeNull();
    expect(within(dialog).queryByText(/42%/)).toBeNull();
  });

  it("never cancels on close: the photo keeps sending and the tray asks for the answers", async () => {
    const { fn, held } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    api.getMediaUpload.mockResolvedValue(READY);
    renderView(api);
    const dialog = await openUpload();
    chooseFile();
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    fireEvent.click(within(dialog).getByRole("button", { name: "Answer later" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    expect(held.signal?.aborted).toBe(false);
    act(() => held.release());
    const row = await rowStatus("sent");
    expect(row.textContent).toContain("waiting for your answers");
    fireEvent.click(within(row).getByRole("button", { name: "Answer questions" }));
    const again = await screen.findByTestId("media-upload-dialog");
    answerAll(again, "Ambros");
    fireEvent.click(within(again).getByRole("button", { name: "Upload photo" }));
    await rowStatus("ready");
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("stops a photo from the tray, and Retry sends it again", async () => {
    const { fn } = heldStorage();
    const api = makeApi(OWNER_ACCESS, [], { sendFileToStorage: fn });
    renderView(api);
    await openUpload();
    chooseFile();
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    fireEvent.click(within(trayRow()).getByRole("button", { name: "Stop" }));
    await rowStatus("stopped");
    expect(fn.mock.calls[0]![3]!.aborted).toBe(true);
    fireEvent.click(within(trayRow()).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
  });

  it("keeps uploading after the screen is gone, and the tray finishes it", async () => {
    const api = makeApi(OWNER_ACCESS, []);
    api.getMediaUpload.mockResolvedValue(READY);
    const onOpenPhoto = vi.fn();
    function Shell({ showPhotos }: { showPhotos: boolean }) {
      return (
        <UploadQueueProvider
          api={api}
          onOpenPhoto={onOpenPhoto}
          pollMs={5}
          maxPollMs={5}
          prepare={sendAsChosen}
          checkDelayMs={0}
        >
          {showPhotos ? (
            <MediaLibraryView api={api} me={ME} onNavigate={vi.fn()} searchDelayMs={0} />
          ) : (
            <p>Another section</p>
          )}
        </UploadQueueProvider>
      );
    }
    const view = render(<Shell showPhotos />);
    const dialog = await openUpload();
    chooseFile();
    answerAll(dialog, "Ambros");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    view.rerender(<Shell showPhotos={false} />);
    expect(screen.getByText("Another section")).toBeTruthy();
    await rowStatus("ready");
    fireEvent.click(screen.getByRole("button", { name: "Open in Photos" }));
    expect(onOpenPhoto).toHaveBeenCalledWith(50, expect.any(Function));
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
    const photos = within(dialog).getByTestId("upload-photos");
    fireEvent.error(photos.querySelector("img")!);
    expect(within(dialog).getByText("Preview will appear after upload.")).toBeTruthy();
    expect(photos.querySelector("img")).toBeNull();
  });

  it("refreshes the open photo's picture when its replacement is ready, keeping unsaved edits", async () => {
    let ready = false;
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    const replaced = photo(1, {
      thumb_url: "https://media.example.test/1-new-thumb.webp",
      variants: {
        thumb: "https://media.example.test/1-new-thumb.webp",
        medium: "https://media.example.test/1-new-medium.webp",
        large: "https://media.example.test/1-new-large.webp",
      },
    });
    api.getMediaUpload.mockImplementation(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "replace",
        status: ready ? "ready" : "processing",
        refusal_reason: null,
        media_asset_id: 1,
      },
      media_asset: ready ? replaced : photo(1),
    }));
    renderView(api);
    fireEvent.click(await screen.findByTestId("photo-tile"));
    const panel = await screen.findByTestId("media-detail-dialog");
    fireEvent.click(await within(panel).findByRole("button", { name: "Replace photo" }));
    const dialog = await screen.findByTestId("media-upload-dialog");
    chooseFile("new-dock.jpg");
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace photo" }));
    await rowStatus("processing");
    const alt = (await within(panel).findByLabelText(
      "Describe the photo for people who can't see it",
    )) as HTMLTextAreaElement;
    fireEvent.change(alt, { target: { value: "Synthetic edit in progress" } });
    api.getLibraryPhoto.mockResolvedValue(detail(replaced));
    const loads = api.getLibraryPhoto.mock.calls.length;
    ready = true;
    await rowStatus("ready");
    await waitFor(() => expect(api.getLibraryPhoto.mock.calls.length).toBeGreaterThan(loads));
    // The panel shows the new picture...
    await waitFor(() =>
      expect(
        Array.from(panel.querySelectorAll("img")).some(
          (img) => img.getAttribute("src") === "https://media.example.test/1-new-large.webp",
        ),
      ).toBe(true),
    );
    // ...and the answers being edited are untouched.
    expect(
      (
        within(panel).getByLabelText(
          "Describe the photo for people who can't see it",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Synthetic edit in progress");
  });

  it("doesn't reload (and wipe edits in) another photo's panel when an upload finishes", async () => {
    let ready = false;
    const api = makeApi(OWNER_ACCESS, [photo(1)]);
    api.getMediaUpload.mockImplementation(async () => (ready ? READY : PROCESSING));
    await startUpload(api);
    await rowStatus("processing");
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

describe("MediaDetailDialog session state (re-review fixes)", () => {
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
