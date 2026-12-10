// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AdminApiClient } from "../lib/api";
import { fakeGetPhotoPicker, pickerOption, pickerResponse } from "../test/photoPicker";
import type { LibraryPhoto, MediaSlotKey, PhotoPickerQuery } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";
import { PhotoPicker } from "./PhotoPicker";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

const HARBOR = pickerOption(1, { alt_text: "Synthetic harbor at dawn" });
const CREW = pickerOption(2, { alt_text: "Synthetic crew at the dock" });
const LAGER = pickerOption(3, {
  alt_text: "Synthetic lager pour",
  eligible: false,
  reasons: ["It shows alcohol or tobacco."],
});

function libraryPhoto(id: number, alt: string): LibraryPhoto {
  return {
    id,
    object_key: `media/2026/synthetic-${id}-large.webp`,
    public_url: null,
    url: null,
    thumb_url: `https://media.example.test/${id}-thumb.webp`,
    variants: { thumb: null, medium: null, large: null },
    alt_text: alt,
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
  };
}

type Mocks = Record<
  | "getPhotoPicker"
  | "updateLibraryPhoto"
  | "startMediaUpload"
  | "sendFileToStorage"
  | "finalizeMediaUpload"
  | "getMediaUpload",
  Mock
>;

function makeApi(getPhotoPicker = fakeGetPhotoPicker([HARBOR, CREW, LAGER])) {
  return {
    getPhotoPicker,
    updateLibraryPhoto: vi.fn(async (id: number, input: { focal_point?: string }) => ({
      media_asset: { ...libraryPhoto(id, "Synthetic"), focal_point: input.focal_point ?? null },
    })),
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
    sendFileToStorage: vi.fn(async () => undefined),
    finalizeMediaUpload: vi.fn().mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: null,
    }),
    getMediaUpload: vi.fn().mockResolvedValue({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: "ready",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: libraryPhoto(50, "Synthetic new crew photo"),
    }),
  } as unknown as AdminApiClient & Mocks;
}

/** A form holding the picked id, like a screen does. */
function Harness({
  api,
  initial = null,
  slot = "homepage",
  onChange = () => undefined,
  branchId,
}: {
  api: AdminApiClient;
  initial?: number | null;
  slot?: MediaSlotKey;
  onChange?: (id: number | null) => void;
  branchId?: number;
}) {
  const [value, setValue] = useState<number | null>(initial);
  return (
    <PhotoPicker
      api={api}
      slot={slot}
      label="Team photo"
      value={value}
      branchId={branchId}
      onChange={(id) => {
        setValue(id);
        onChange(id);
      }}
      uploadPollMs={1}
    />
  );
}

async function openPicker() {
  fireEvent.click(screen.getByTestId("photo-picker-choose"));
  const dialog = await screen.findByTestId("photo-picker-dialog");
  await within(dialog).findByTestId("photo-picker-grid");
  return dialog;
}

function answer(question: string, option: string, scope: HTMLElement) {
  fireEvent.click(
    within(within(scope).getByRole("radiogroup", { name: question })).getByRole("radio", {
      name: option,
    }),
  );
}

async function uploadNewPhoto() {
  fireEvent.click(screen.getByTestId("photo-picker-upload"));
  const upload = await screen.findByTestId("media-upload-dialog");
  fireEvent.change(within(upload).getByTestId("photo-file-input"), {
    target: { files: [new File(["synthetic"], "crew.jpg", { type: "image/jpeg" })] },
  });
  fireEvent.change(
    within(upload).getByLabelText("Describe the photo for people who can't see it"),
    {
      target: { value: "Synthetic new crew photo" },
    },
  );
  answer("Is this an old photo for the history pages?", "No", upload);
  answer("Does this photo show alcohol?", "No", upload);
  answer("Does it show tobacco or vaping?", "No", upload);
  answer("Could anyone in it be under 21?", "No", upload);
  answer("Who owns this photo?", "Not sure", upload);
  fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
  return upload;
}

describe("PhotoPicker", () => {
  it("shows the chosen photo, then a grid of photos that fit and a collapsed list of ones that don't", async () => {
    const api = makeApi();
    const onChange = vi.fn();
    render(<Harness api={api} initial={1} onChange={onChange} />);

    expect(await screen.findByText("Synthetic harbor at dawn")).toBeTruthy();
    expect(api.getPhotoPicker).toHaveBeenCalledWith(
      expect.objectContaining({ slot: "homepage", includeId: 1 }),
    );
    expect(screen.getByTestId("photo-picker-choose").textContent).toContain("Change photo");

    const dialog = await openPicker();
    const grid = within(dialog).getByTestId("photo-picker-grid");
    const tiles = within(grid).getAllByRole("button");
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      "Chosen: Synthetic harbor at dawn",
      "Synthetic crew at the dock",
    ]);
    expect(tiles[0]!.getAttribute("aria-pressed")).toBe("true");

    // The photos that don't fit stay folded away until asked for, with the plain reason.
    expect(within(dialog).queryByTestId("photo-picker-ineligible")).toBeNull();
    const toggle = within(dialog).getByRole("button", { name: "Can't be used here (1)" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    const ineligible = within(dialog).getByTestId("photo-picker-ineligible");
    expect(ineligible.textContent).toContain("Synthetic lager pour");
    expect(ineligible.textContent).toContain("It shows alcohol or tobacco.");
    expect(within(ineligible).queryByRole("button")).toBeNull();

    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic crew at the dock/ }));
    expect(onChange).toHaveBeenLastCalledWith(2);
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(screen.getByTestId("photo-picker-current").textContent).toBe(
      "Synthetic crew at the dock",
    );
  });

  it("searches both lists by what's in the photo", async () => {
    const api = makeApi();
    render(<Harness api={api} />);
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
    const dialog = await openPicker();
    fireEvent.change(within(dialog).getByTestId("photo-picker-search"), {
      target: { value: "DOCK" },
    });
    expect(
      within(within(dialog).getByTestId("photo-picker-grid"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Synthetic crew at the dock"]);
    expect(within(dialog).queryByText(/Can't be used here/)).toBeNull();

    fireEvent.change(within(dialog).getByTestId("photo-picker-search"), {
      target: { value: "nothing like this" },
    });
    expect(within(dialog).getByText("No photos that fit here match your search.")).toBeTruthy();
  });

  it("uploads a new photo for the slot and chooses it once it's ready", async () => {
    const pickerFake = vi.fn(async (query: PhotoPickerQuery) =>
      pickerResponse(
        query.includeId === 50
          ? [pickerOption(50, { alt_text: "Synthetic new crew photo" }), HARBOR]
          : [HARBOR],
        query.slot,
      ),
    );
    const api = makeApi(pickerFake);
    const onChange = vi.fn();
    render(<Harness api={api} slot="island_crest" branchId={7} onChange={onChange} />);
    await openPicker();
    await uploadNewPhoto();

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(50));
    expect(api.startMediaUpload).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "create", slot: "island_crest", branchId: 7 }),
      expect.any(AbortSignal),
    );
    // The site question came filled in for an Ambros spot.
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({ usage_scope: "open_corporate" }),
    );
    expect(pickerFake).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "island_crest", branchId: 7, includeId: 50 }),
    );
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(screen.queryByTestId("media-upload-dialog")).toBeNull();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("Synthetic new crew photo");
  });

  it("explains why a new upload can't be used here, and keeps the field as it was", async () => {
    const pickerFake = vi.fn(async (query: PhotoPickerQuery) =>
      pickerResponse(
        query.includeId === 50
          ? [
              HARBOR,
              pickerOption(50, {
                alt_text: "Synthetic new crew photo",
                eligible: false,
                reasons: ["It may show someone under 21."],
              }),
            ]
          : [HARBOR],
        query.slot,
      ),
    );
    const api = makeApi(pickerFake);
    const onChange = vi.fn();
    render(<Harness api={api} onChange={onChange} />);
    const dialog = await openPicker();
    await uploadNewPhoto();

    const note = await within(dialog).findByTestId("photo-picker-upload-note");
    expect(note.textContent).toContain("Your photo is ready, but it can't be used here.");
    expect(note.textContent).toContain("It may show someone under 21.");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("media-upload-dialog")).toBeNull();
    expect(screen.getByTestId("photo-picker-dialog")).toBeTruthy();
  });

  it("removes the photo when the spot allows none, and never offers Remove when it doesn't", async () => {
    const api = makeApi();
    const onChange = vi.fn();
    const { unmount } = render(<Harness api={api} initial={1} onChange={onChange} />);
    await screen.findByText("Synthetic harbor at dawn");
    fireEvent.click(screen.getByTestId("photo-picker-remove"));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
    expect(screen.queryByTestId("photo-picker-remove")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("photo-picker-choose"));
    unmount();

    render(
      <PhotoPicker
        api={api}
        slot="homepage"
        label="Hero"
        value={1}
        onChange={vi.fn()}
        allowNone={false}
      />,
    );
    await screen.findByText("Synthetic harbor at dawn");
    expect(screen.queryByTestId("photo-picker-remove")).toBeNull();
  });

  it("works from the keyboard: search first, arrow keys between photos, Escape to close", async () => {
    const api = makeApi(fakeGetPhotoPicker([HARBOR, CREW, pickerOption(4)]));
    const onChange = vi.fn();
    render(<Harness api={api} onChange={onChange} />);
    const dialog = await openPicker();
    expect(document.activeElement).toBe(within(dialog).getByTestId("photo-picker-search"));

    const grid = within(dialog).getByTestId("photo-picker-grid");
    const tiles = within(grid).getAllByRole("button");
    tiles.forEach((tile) => expect(tile.tagName).toBe("BUTTON"));
    tiles[0]!.focus();
    fireEvent.keyDown(tiles[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(tiles[1]);
    fireEvent.keyDown(tiles[1]!, { key: "End" });
    expect(document.activeElement).toBe(tiles[2]);
    fireEvent.keyDown(tiles[2]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tiles[1]);
    fireEvent.keyDown(tiles[1]!, { key: "Home" });
    expect(document.activeElement).toBe(tiles[0]);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId("photo-picker-choose"));
  });

  it("takes off a chosen photo the new slot can't use, and says why", async () => {
    const getPhotoPicker = fakeGetPhotoPicker([HARBOR], {
      event_21: [pickerOption(3, { alt_text: "Synthetic lager pour" })],
      event: [{ ...LAGER }],
    });
    const api = makeApi(getPhotoPicker);
    const onChange = vi.fn();
    function EventForm() {
      const [adults, setAdults] = useState(true);
      const [value, setValue] = useState<number | null>(3);
      return (
        <>
          <button type="button" onClick={() => setAdults((a) => !a)}>
            Toggle 21+
          </button>
          <PhotoPicker
            api={api}
            slot={adults ? "event_21" : "event"}
            label="Photo"
            value={value}
            onChange={(id) => {
              setValue(id);
              onChange(id);
            }}
          />
        </>
      );
    }
    render(<EventForm />);
    expect(await screen.findByText("Synthetic lager pour")).toBeTruthy();
    expect(screen.queryByTestId("photo-picker-warning")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Toggle 21+" }));
    const cleared = await screen.findByTestId("photo-picker-cleared");
    expect(cleared.textContent).toContain("Synthetic lager pour");
    expect(cleared.textContent).toContain("It shows alcohol or tobacco.");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "event", includeId: 3 }),
    );
  });

  it("lets library managers click the photo to set its focus point; others only see it", async () => {
    const api = makeApi(
      fakeGetPhotoPicker(
        [pickerOption(1, { focal_point: "50% 50%" })],
        {},
        {
          manage_library: true,
          clear_rights: false,
        },
      ),
    );
    const { unmount } = render(<Harness api={api} initial={1} />);
    const area = await screen.findByRole("slider", { name: "Focus point" });
    area.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 }) as DOMRect;
    fireEvent.click(area, { clientX: 50, clientY: 75 });
    expect(area.getAttribute("aria-valuetext")).toBe("25% across, 75% down");
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.click(screen.getByTestId("photo-picker-save-focus"));
    await waitFor(() =>
      expect(api.updateLibraryPhoto).toHaveBeenCalledWith(1, { focal_point: "30% 75%" }),
    );
    expect(await screen.findByText("Focus point saved.")).toBeTruthy();
    unmount();

    const viewer = makeApi(fakeGetPhotoPicker([pickerOption(1, { focal_point: "20% 30%" })]));
    render(<Harness api={viewer} initial={1} />);
    await screen.findByText("Synthetic photo 1");
    expect(screen.queryByRole("slider", { name: "Focus point" })).toBeNull();
    expect(screen.queryByTestId("photo-picker-save-focus")).toBeNull();
    expect(screen.getByTestId("photo-picker-focal-dot")).toBeTruthy();
  });

  it("shows view-only staff the saved photo without asking the picker", async () => {
    const api = makeApi();
    render(
      <PhotoPicker
        api={api}
        slot="homepage"
        label="Team photo"
        value={9}
        onChange={vi.fn()}
        disabled
        fallback={{ id: 9, alt_text: "Synthetic saved team", url: "https://media.example.test/9" }}
      />,
    );
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("Synthetic saved team");
    expect(screen.queryByTestId("photo-picker-choose")).toBeNull();
    expect(api.getPhotoPicker).not.toHaveBeenCalled();
  });
});
