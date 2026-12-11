// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { TOBACCO_REFUSAL } from "../lib/mediaAnswers";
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
  | "getMediaUpload"
  | "checkMediaUpload",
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
    checkMediaUpload: vi.fn().mockResolvedValue({ slot: "homepage", conflicts: [] }),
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
  altHint,
}: {
  altHint?: string;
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
      altHint={altHint}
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
  answer("Are there people in the photo?", "Yes", upload);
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

  it("searches on the server, so a match outside the first page is found", async () => {
    const OLD = pickerOption(400, { alt_text: "Synthetic old dock crane" });
    // The first page (no words) doesn't reach the old photo; the server finds it by its words.
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) => {
      const words = query.q?.toLowerCase();
      if (!words) return pickerResponse([HARBOR, LAGER], query.slot);
      return pickerResponse(
        [HARBOR, CREW, LAGER, OLD].filter((o) => o.alt_text.toLowerCase().includes(words)),
        query.slot,
      );
    });
    const api = makeApi(getPhotoPicker);
    render(<Harness api={api} />);
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
    const dialog = await openPicker();
    expect(within(dialog).queryByText("Synthetic old dock crane")).toBeNull();
    fireEvent.change(within(dialog).getByTestId("photo-picker-search"), {
      target: { value: "DOCK" },
    });
    await waitFor(() =>
      expect(
        within(within(dialog).getByTestId("photo-picker-grid"))
          .getAllByRole("button")
          .map((b) => b.textContent),
      ).toEqual(["Synthetic crew at the dock", "Synthetic old dock crane"]),
    );
    expect(getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "homepage", q: "DOCK" }),
    );
    expect(within(dialog).queryByText(/Can't be used here/)).toBeNull();

    fireEvent.change(within(dialog).getByTestId("photo-picker-search"), {
      target: { value: "nothing like this" },
    });
    expect(
      await within(dialog).findByText("No photos that fit here match your search."),
    ).toBeTruthy();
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
      expect.objectContaining({ keepInPhotos: false }),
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

/** A promise the test settles when it chooses. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** An event form: the slot follows the 21+ box, and the record can be switched. */
function EventForm({
  api,
  initial = { record: 1, value: 3 as number | null, adults: true },
  onChange = () => undefined,
}: {
  api: AdminApiClient;
  initial?: { record: number; value: number | null; adults: boolean };
  onChange?: (id: number | null) => void;
}) {
  const [adults, setAdults] = useState(initial.adults);
  const [record, setRecord] = useState(initial);
  const [value, setValue] = useState<number | null>(initial.value);
  return (
    <>
      <button type="button" onClick={() => setAdults((a) => !a)}>
        Toggle 21+
      </button>
      <button
        type="button"
        onClick={() => {
          // Another saved record opens: its own photo and setting, no rule change.
          setRecord({ record: 2, value: 3, adults: false });
          setAdults(false);
          setValue(3);
        }}
      >
        Open record 2
      </button>
      <PhotoPicker
        api={api}
        slot={adults ? "event_21" : "event"}
        label="Photo"
        value={value}
        recordKey={record.record}
        onChange={(id) => {
          setValue(id);
          onChange(id);
        }}
      />
    </>
  );
}

describe("PhotoPicker review fixes (Gemini and CodeRabbit on #80)", () => {
  it("never lets an upload that finishes after another photo was chosen replace that choice", async () => {
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        pickerResponse(
          query.includeId === 50 ? [pickerOption(50), HARBOR, CREW] : [HARBOR, CREW],
          query.slot,
        ),
      ),
    );
    let ready = false;
    api.getMediaUpload.mockImplementation(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: ready ? "ready" : "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: libraryPhoto(50, "Synthetic new crew photo"),
    }));
    const onChange = vi.fn();
    render(<Harness api={api} onChange={onChange} />);
    await openPicker();
    const upload = await uploadNewPhoto();
    await within(upload).findByText("Getting your photo ready…");
    // Close the upload while it's still getting ready, then choose an existing photo.
    // The footer's Close (the header's X is labelled Close too).
    const closes = within(upload).getAllByRole("button", { name: "Close" });
    fireEvent.click(closes[closes.length - 1]!);
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    const grid = screen.getByTestId("photo-picker-grid");
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic crew at the dock/ }));
    expect(onChange).toHaveBeenLastCalledWith(2);

    const polls = api.getMediaUpload.mock.calls.length;
    ready = true;
    await waitFor(() => expect(api.getMediaUpload.mock.calls.length).toBeGreaterThan(polls));
    await new Promise((r) => setTimeout(r, 20));
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(api.getPhotoPicker).not.toHaveBeenCalledWith(expect.objectContaining({ includeId: 50 }));
    expect(screen.getByTestId("photo-picker-current").textContent).toBe(
      "Synthetic crew at the dock",
    );
  });

  it("keeps a new upload whose check failed, and checks it again instead of calling it ineligible", async () => {
    let fail = true;
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) => {
        if (query.includeId === 50 && fail) throw new Error("offline");
        return pickerResponse(
          query.includeId === 50
            ? [pickerOption(50, { alt_text: "Synthetic new" }), HARBOR]
            : [HARBOR],
          query.slot,
        );
      }),
    );
    const onChange = vi.fn();
    render(<Harness api={api} onChange={onChange} />);
    const dialog = await openPicker();
    await uploadNewPhoto();
    const unchecked = await within(dialog).findByTestId("photo-picker-upload-unchecked");
    expect(within(dialog).queryByTestId("photo-picker-upload-note")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(within(unchecked).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(50));
  });

  it("never clears a photo when the check after a rule change fails, and holds Save until it works", async () => {
    let fail = true;
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) => {
      if (query.slot === "event" && fail) throw new Error("offline");
      return pickerResponse(
        query.slot === "event_21"
          ? [pickerOption(3, { alt_text: "Synthetic lager pour" })]
          : [{ ...LAGER }],
        query.slot,
      );
    });
    const api = makeApi(getPhotoPicker);
    const onChange = vi.fn();
    const checking = vi.fn();
    function Form() {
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
            onCheckingChange={checking}
            onChange={(id) => {
              setValue(id);
              onChange(id);
            }}
          />
        </>
      );
    }
    render(<Form />);
    await screen.findByText("Synthetic lager pour");
    fireEvent.click(screen.getByRole("button", { name: "Toggle 21+" }));
    const failed = await screen.findByTestId("photo-picker-check-failed");
    expect(onChange).not.toHaveBeenCalled();
    expect(checking).toHaveBeenLastCalledWith(true);

    fail = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Check again" }));
    expect(await screen.findByTestId("photo-picker-cleared")).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(checking).toHaveBeenLastCalledWith(false);
  });

  it("checks against a rule changed while the first lookup was still out", async () => {
    const first = deferred<ReturnType<typeof pickerResponse>>();
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) => {
      if (query.slot === "event_21") return first.promise;
      return pickerResponse([{ ...LAGER }], query.slot);
    });
    const onChange = vi.fn();
    render(<EventForm api={makeApi(getPhotoPicker)} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle 21+" }));
    expect(await screen.findByTestId("photo-picker-cleared")).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith(null);
    first.resolve(pickerResponse([pickerOption(3)], "event_21"));
  });

  it("takes off a photo the new rule doesn't even list for this person, and says so", async () => {
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) =>
      query.slot === "event_21"
        ? pickerResponse([pickerOption(3, { alt_text: "Synthetic lager pour" })], query.slot)
        : { ...pickerResponse([HARBOR], query.slot), label: "Event" },
    );
    const onChange = vi.fn();
    render(<EventForm api={makeApi(getPhotoPicker)} onChange={onChange} />);
    await screen.findByText("Synthetic lager pour");
    fireEvent.click(screen.getByRole("button", { name: "Toggle 21+" }));
    const cleared = await screen.findByTestId("photo-picker-cleared");
    expect(cleared.textContent).toContain("Synthetic lager pour");
    expect(cleared.textContent).toContain("It can't be used for event.");
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps another record's saved photo, with a warning, when that record opens", async () => {
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) =>
      pickerResponse(
        query.slot === "event_21"
          ? [pickerOption(3, { alt_text: "Synthetic lager pour" })]
          : [{ ...LAGER }],
        query.slot,
      ),
    );
    const onChange = vi.fn();
    render(<EventForm api={makeApi(getPhotoPicker)} onChange={onChange} />);
    await screen.findByText("Synthetic lager pour");
    fireEvent.click(screen.getByRole("button", { name: "Open record 2" }));
    expect(await screen.findByTestId("photo-picker-warning")).toBeTruthy();
    expect(screen.queryByTestId("photo-picker-cleared")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("drops a check still out when the form closes, so it can't clear the next form's photo", async () => {
    const pending = deferred<ReturnType<typeof pickerResponse>>();
    let first = true;
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) => {
      if (query.slot === "event" && first) {
        first = false;
        return pending.promise;
      }
      return pickerResponse(
        [pickerOption(3, { alt_text: "Synthetic lager pour" }), HARBOR],
        query.slot,
      );
    });
    const api = makeApi(getPhotoPicker);
    const oldChange = vi.fn();
    const { unmount } = render(<EventForm api={api} onChange={oldChange} />);
    await screen.findByText("Synthetic lager pour");
    fireEvent.click(screen.getByRole("button", { name: "Toggle 21+" }));
    unmount();
    pending.resolve(pickerResponse([{ ...LAGER }], "event"));
    await new Promise((r) => setTimeout(r, 10));
    expect(oldChange).not.toHaveBeenCalled();
  });

  it("keeps a focus-point save with the photo that started it", async () => {
    const save = deferred<{ media_asset: LibraryPhoto }>();
    const api = makeApi(
      fakeGetPhotoPicker(
        [pickerOption(1, { focal_point: "50% 50%" }), CREW],
        {},
        {
          manage_library: true,
          clear_rights: false,
        },
      ),
    );
    api.updateLibraryPhoto.mockImplementation(() => save.promise);
    render(<Harness api={api} initial={1} />);
    const area = await screen.findByRole("slider", { name: "Focus point" });
    area.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) as DOMRect;
    fireEvent.click(area, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByTestId("photo-picker-save-focus"));
    expect(screen.getByTestId("photo-picker-save-focus").textContent).toContain("Saving");

    // Another photo is chosen while the save is out: it isn't busy, and A's answer stays off it.
    const dialog = await openPicker();
    fireEvent.click(within(dialog).getByRole("button", { name: /Synthetic crew at the dock/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(screen.getByTestId("photo-picker-save-focus").textContent).not.toContain("Saving");
    save.resolve({ media_asset: { ...libraryPhoto(1, "A"), focal_point: "10% 10%" } });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText("Focus point saved.")).toBeNull();
  });

  it("keeps a failed focus-point save's error with the photo that started it", async () => {
    const save = deferred<{ media_asset: LibraryPhoto }>();
    const api = makeApi(
      fakeGetPhotoPicker(
        [pickerOption(1), CREW],
        {},
        { manage_library: true, clear_rights: false },
      ),
    );
    api.updateLibraryPhoto.mockImplementation(() => save.promise);
    render(<Harness api={api} initial={1} />);
    const area = await screen.findByRole("slider", { name: "Focus point" });
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.click(screen.getByTestId("photo-picker-save-focus"));
    const dialog = await openPicker();
    fireEvent.click(within(dialog).getByRole("button", { name: /Synthetic crew at the dock/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    save.reject(new Error("offline"));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText("The focus point didn't save. Try again.")).toBeNull();
  });

  it("edits the focus point on the whole, uncropped photo", async () => {
    const api = makeApi(
      fakeGetPhotoPicker([pickerOption(1)], {}, { manage_library: true, clear_rights: false }),
    );
    render(<Harness api={api} initial={1} />);
    const area = await screen.findByRole("slider", { name: "Focus point" });
    const img = area.querySelector("img")!;
    expect(img.className).not.toMatch(/object-cover|aspect-/);
  });

  it("never asks the picker for view-only staff, with or without a saved photo to show", async () => {
    const api = makeApi();
    render(
      <PhotoPicker
        api={api}
        slot="island_hero"
        label="Main photo"
        value={9}
        onChange={vi.fn()}
        disabled
      />,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("A photo is chosen.");
    expect(api.getPhotoPicker).not.toHaveBeenCalled();
  });

  it("keeps the server's verdict on a saved photo shown without the picker", () => {
    const api = makeApi();
    render(
      <PhotoPicker
        api={api}
        slot="homepage"
        label="Team photo"
        value={9}
        onChange={vi.fn()}
        disabled
        fallback={{
          id: 9,
          alt_text: "Synthetic saved team",
          url: null,
          eligible: false,
          reasons: ["Shows minors"],
        }}
      />,
    );
    expect(screen.getByTestId("photo-picker-warning").textContent).toContain("Shows minors");
  });
});

describe("PhotoPicker: a new photo's check that's superseded (Gemini re-review)", () => {
  function setup() {
    const check = deferred<ReturnType<typeof pickerResponse>>();
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        query.includeId === 50 ? check.promise : pickerResponse([HARBOR, CREW], query.slot),
      ),
    );
    const onChange = vi.fn();
    render(<Harness api={api} onChange={onChange} />);
    return { check, onChange };
  }

  it("drops Checking… when the picker closes and reopens while the check is out", async () => {
    const { check, onChange } = setup();
    const dialog = await openPicker();
    await uploadNewPhoto();
    expect(await within(dialog).findByTestId("photo-picker-checking-upload")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    expect(screen.queryByTestId("media-upload-dialog")).toBeNull();
    const again = await openPicker();
    expect(within(again).queryByTestId("photo-picker-checking-upload")).toBeNull();
    check.resolve(pickerResponse([pickerOption(50)], "homepage"));
    await new Promise((r) => setTimeout(r, 10));
    expect(onChange).not.toHaveBeenCalled();
    expect(within(again).queryByTestId("photo-picker-checking-upload")).toBeNull();
  });

  it("drops Checking… when another photo is chosen while the check is out", async () => {
    const { onChange } = setup();
    const dialog = await openPicker();
    await uploadNewPhoto();
    await within(dialog).findByTestId("photo-picker-checking-upload");
    fireEvent.click(
      within(within(dialog).getByTestId("photo-picker-grid")).getByRole("button", {
        name: /Synthetic crew at the dock/,
      }),
    );
    expect(onChange).toHaveBeenLastCalledWith(2);
    const again = await openPicker();
    expect(within(again).queryByTestId("photo-picker-checking-upload")).toBeNull();
  });
});

describe("PhotoPicker upload: know before you upload (slice M-Q0)", () => {
  const UNDER_21 = "Photos for Rewards items can't show anyone who might be under 21.";

  /** The API's check: someone who may be under 21 can't go on a Rewards item. */
  function rewardsApi() {
    const api = makeApi();
    api.checkMediaUpload.mockImplementation(
      async (input: { answers: { shows_minors?: boolean } }) => ({
        slot: "reward_item",
        conflicts: input.answers.shows_minors
          ? [{ question: "minors", message: UNDER_21, reasons: ["It may show someone under 21."] }]
          : [],
      }),
    );
    return api;
  }

  async function openUpload(api: AdminApiClient, props: { altHint?: string } = {}) {
    render(<Harness api={api} slot="reward_item" {...props} />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "canopy.jpg", { type: "image/jpeg" })] },
    });
    return upload;
  }

  it("warns under the under-21 question as soon as it's answered, before anything uploads", async () => {
    const api = rewardsApi();
    const upload = await openUpload(api, { altHint: "Synthetic Canopy" });
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);

    const warning = await within(upload).findByTestId("answer-warning-minors");
    expect(warning.textContent).toBe(UNDER_21);
    // It sits with the question that caused it.
    expect(warning.closest("[data-question='minors']")).not.toBeNull();
    expect(api.checkMediaUpload).toHaveBeenLastCalledWith(
      expect.objectContaining({
        slot: "reward_item",
        answers: { shows_minors: true, usage_scope: "current_guam" },
      }),
      expect.any(AbortSignal),
    );
    expect(within(upload).getByTestId("upload-slot-conflict")).toBeTruthy();
    // No plain "Upload photo": only the explicit Photos-only choice, or a different photo.
    expect(within(upload).queryByRole("button", { name: "Upload photo" })).toBeNull();
    expect(within(upload).getByTestId("upload-choose-different")).toBeTruthy();
    expect(api.startMediaUpload).not.toHaveBeenCalled();

    // Changing the answer clears the warning.
    answer("Could anyone in it be under 21?", "No", upload);
    await waitFor(() => expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull());
    expect(within(upload).getByRole("button", { name: "Upload photo" })).toBeTruthy();
  });

  it("uploads only through Save to Photos only, and says so to the server", async () => {
    const api = rewardsApi();
    const upload = await openUpload(api, { altHint: "Synthetic Canopy" });
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Not sure", upload);
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Who owns this photo?", "Not sure", upload);
    await within(upload).findByTestId("answer-warning-minors");

    fireEvent.click(
      within(upload).getByRole("button", { name: "Save to Photos only (can't go here)" }),
    );
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalled());
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({ shows_minors: true, alt_text: "Synthetic Canopy" }),
      expect.objectContaining({ keepInPhotos: true }),
    );
  });

  it("asks about age only when there are people, and No people uploads cleanly", async () => {
    const api = rewardsApi();
    const upload = await openUpload(api, { altHint: "Synthetic Canopy" });
    expect(
      within(upload).queryByRole("radiogroup", { name: "Could anyone in it be under 21?" }),
    ).toBeNull();
    answer("Are there people in the photo?", "No people", upload);
    expect(
      within(upload).queryByRole("radiogroup", { name: "Could anyone in it be under 21?" }),
    ).toBeNull();
    answer("Does this photo show alcohol?", "Yes", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Who owns this photo?", "Not sure", upload);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));

    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalled());
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({
        shows_minors: false,
        usage_scope: "current_guam",
        depicts_alcohol_or_tobacco: true,
      }),
      expect.objectContaining({ keepInPhotos: false }),
    );
    expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull();
  });

  it("fills in the description from the record, still editable, and skips the site question the spot decides", async () => {
    const api = rewardsApi();
    const upload = await openUpload(api, { altHint: "Synthetic Canopy" });
    const description = within(upload).getByLabelText(
      "Describe the photo for people who can't see it",
    ) as HTMLTextAreaElement;
    expect(description.value).toBe("Synthetic Canopy");
    expect(upload.textContent).toContain("We filled this in for you.");
    fireEvent.change(description, { target: { value: "Synthetic Canopy at the beach" } });
    expect(description.value).toBe("Synthetic Canopy at the beach");
    expect(
      within(upload).queryByRole("radiogroup", { name: "Which website is this photo for?" }),
    ).toBeNull();
    // The description comes after the questions that can stop the photo going here.
    const people = within(upload).getByRole("radiogroup", {
      name: "Are there people in the photo?",
    });
    expect(
      people.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("starts with an empty description when the record has no name yet", async () => {
    const upload = await openUpload(rewardsApi(), { altHint: "  " });
    const description = within(upload).getByLabelText(
      "Describe the photo for people who can't see it",
    ) as HTMLTextAreaElement;
    expect(description.value).toBe("");
  });

  it("shows the server's refusal under the question too, if the form's check was skipped", async () => {
    const api = makeApi();
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "slot_conflict",
        message: `This photo can't be used here. ${UNDER_21}`,
        details: { minors: [UNDER_21] },
      }),
    );
    const upload = await openUpload(api, { altHint: "Synthetic Canopy" });
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Who owns this photo?", "Not sure", upload);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    expect((await within(upload).findByTestId("answer-warning-minors")).textContent).toBe(UNDER_21);
    expect(
      within(upload).getByRole("button", { name: "Save to Photos only (can't go here)" }),
    ).toBeTruthy();
  });
});

describe("PhotoPicker upload: the site question", () => {
  it("asks it for a 21+ event, and presets Ambros for an all-ages event", async () => {
    const api = makeApi();
    const { unmount } = render(<Harness api={api} slot="event_21" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    let upload = await screen.findByTestId("media-upload-dialog");
    expect(
      within(upload).getByRole("radiogroup", { name: "Which website is this photo for?" }),
    ).toBeTruthy();
    unmount();

    render(<Harness api={api} slot="event" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    upload = await screen.findByTestId("media-upload-dialog");
    expect(
      within(upload).queryByRole("radiogroup", { name: "Which website is this photo for?" }),
    ).toBeNull();
    answer("Are there people in the photo?", "No people", upload);
    // Where it may be used isn't decided until the alcohol answer (alcohol makes it an alcohol
    // brand photo), so it isn't sent before then.
    await waitFor(() =>
      expect(api.checkMediaUpload).toHaveBeenLastCalledWith(
        expect.objectContaining({ slot: "event", answers: { shows_minors: false } }),
        expect.any(AbortSignal),
      ),
    );
    answer("Does this photo show alcohol?", "No", upload);
    await waitFor(() =>
      expect(api.checkMediaUpload).toHaveBeenLastCalledWith(
        expect.objectContaining({
          slot: "event",
          answers: expect.objectContaining({ usage_scope: "open_corporate" }),
        }),
        expect.any(AbortSignal),
      ),
    );
  });
});

describe("PhotoPicker upload: the check's timing and failures (M-Q0 review)", () => {
  const UNDER_21 = "Photos for Rewards items can't show anyone who might be under 21.";
  const conflict = { question: "minors", message: UNDER_21, reasons: [] };

  async function openUpload(api: AdminApiClient) {
    render(<Harness api={api} slot="reward_item" altHint="Synthetic Canopy" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["a"], "canopy-a.jpg", { type: "image/jpeg" })] },
    });
    return upload;
  }

  function answerRest(upload: HTMLElement, minors = "No") {
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", minors, upload);
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Who owns this photo?", "Not sure", upload);
  }

  it("never shows an answer about older answers, even one that lands before the next check starts", async () => {
    const api = makeApi();
    const first = deferred<{ slot: string; conflicts: unknown[] }>();
    api.checkMediaUpload.mockImplementationOnce(() => first.promise);
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [] });
    const upload = await openUpload(api);
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalledTimes(1));
    // The answer changes; the old answer arrives while the next check is still waiting to start.
    answer("Could anyone in it be under 21?", "No", upload);
    first.resolve({ slot: "reward_item", conflicts: [conflict] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull();
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalledTimes(2));
    expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull();
  });

  it("unlocks Upload when the check fails, and says the server checks again", async () => {
    const api = makeApi();
    api.checkMediaUpload.mockResolvedValueOnce({ slot: "reward_item", conflicts: [conflict] });
    api.checkMediaUpload.mockRejectedValue(new Error("offline"));
    const upload = await openUpload(api);
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);
    await within(upload).findByTestId("answer-warning-minors");
    // The next answers can't be checked: the old warning must not keep Upload locked.
    answer("Does this photo show alcohol?", "No", upload);
    await within(upload).findByTestId("upload-check-note");
    expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull();
    expect(within(upload).getByRole("button", { name: "Upload photo" })).toBeTruthy();
  });

  it("stops at Cancel while the answers are checked before upload, and locks the form meanwhile", async () => {
    const api = makeApi();
    const pending = deferred<{ slot: string; conflicts: unknown[] }>();
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [] });
    const upload = await openUpload(api);
    answerRest(upload);
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalled());
    let signal: AbortSignal | undefined;
    api.checkMediaUpload.mockImplementation((_input: unknown, s?: AbortSignal) => {
      signal = s;
      return pending.promise;
    });
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    const checking = await within(upload).findByRole("button", { name: /Checking/ });
    // A second press does nothing; the answers can't change mid-check.
    fireEvent.click(checking);
    expect(
      within(within(upload).getByRole("radiogroup", { name: "Who owns this photo?" }))
        .getAllByRole("radio")
        .every((radio) => (radio as HTMLButtonElement).disabled),
    ).toBe(true);
    fireEvent.click(within(upload).getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    pending.resolve({ slot: "reward_item", conflicts: [] });
    await within(upload).findByText("The upload was stopped. Nothing was saved.");
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("sends nothing when a different photo is chosen while the answers are checked", async () => {
    const api = makeApi();
    const pending = deferred<{ slot: string; conflicts: unknown[] }>();
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [] });
    const upload = await openUpload(api);
    answerRest(upload);
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalled());
    api.checkMediaUpload.mockImplementationOnce(() => pending.promise);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await within(upload).findByRole("button", { name: /Checking/ });
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["b"], "canopy-b.jpg", { type: "image/jpeg" })] },
    });
    pending.resolve({ slot: "reward_item", conflicts: [] });
    await within(upload).findByText(/You chose a different photo, so nothing was uploaded/);
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    expect(upload.textContent).toContain("canopy-b.jpg");
  });

  it("says only what's wrong with a file that can't be used, chosen mid-check", async () => {
    const api = makeApi();
    const pending = deferred<{ slot: string; conflicts: unknown[] }>();
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [] });
    const upload = await openUpload(api);
    answerRest(upload);
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalled());
    api.checkMediaUpload.mockImplementationOnce(() => pending.promise);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await within(upload).findByRole("button", { name: /Checking/ });
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });
    pending.resolve({ slot: "reward_item", conflicts: [] });
    await waitFor(() => expect(within(upload).getByRole("button", { name: "Upload photo" })));
    expect(upload.textContent).toContain("Upload a JPG, PNG, WebP or HEIC photo.");
    expect(upload.textContent).not.toContain("You chose a different photo");
    expect(api.startMediaUpload).not.toHaveBeenCalled();
  });

  it("keeps a check that clears the warning when Save to Photos only is pressed with no photo", async () => {
    const api = makeApi();
    api.checkMediaUpload.mockResolvedValueOnce({ slot: "reward_item", conflicts: [conflict] });
    const clearing = deferred<{ slot: string; conflicts: unknown[] }>();
    render(<Harness api={api} slot="reward_item" altHint="Synthetic Canopy" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);
    await within(upload).findByTestId("answer-warning-minors");
    // The answer that clears it is being checked when the person presses Photos only, with no
    // photo chosen yet: nothing starts, and the check still lands.
    api.checkMediaUpload.mockImplementationOnce(() => clearing.promise);
    answer("Could anyone in it be under 21?", "No", upload);
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalledTimes(2));
    fireEvent.click(within(upload).getByTestId("upload-keep-in-photos"));
    expect(await within(upload).findByText("Choose a photo first.")).toBeTruthy();
    clearing.resolve({ slot: "reward_item", conflicts: [] });
    await waitFor(() => expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull());
    expect(within(upload).getByRole("button", { name: "Upload photo" })).toBeTruthy();
    expect(within(upload).getByTestId("upload-answers").getAttribute("data-spot-check")).toBe(
      "done",
    );
    expect(api.startMediaUpload).not.toHaveBeenCalled();
  });

  it("doesn't offer Photos only for tobacco, which can't be saved anywhere", async () => {
    const api = makeApi();
    api.checkMediaUpload.mockResolvedValue({
      slot: "homepage",
      conflicts: [
        {
          question: "tobacco",
          message: "Photos for the homepage can't show tobacco or vaping.",
          reasons: [],
        },
      ],
    });
    render(<Harness api={api} slot="homepage" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    answer("Does it show tobacco or vaping?", "Yes", upload);
    const box = await within(upload).findByTestId("upload-slot-conflict");
    expect(box.textContent).toContain(TOBACCO_REFUSAL);
    expect(within(upload).queryByTestId("upload-keep-in-photos")).toBeNull();
    expect(within(upload).getByTestId("upload-choose-different")).toBeTruthy();
  });

  it("keeps the server's refusal on screen: the same answers aren't checked over it", async () => {
    const api = makeApi();
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [] });
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "slot_conflict",
        message: `This photo can't be used here. ${UNDER_21}`,
        details: { minors: [UNDER_21] },
      }),
    );
    const upload = await openUpload(api);
    answerRest(upload);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await within(upload).findByTestId("answer-warning-minors");
    const calls = api.checkMediaUpload.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(api.checkMediaUpload.mock.calls.length).toBe(calls);
    expect(within(upload).getByTestId("answer-warning-minors").textContent).toBe(UNDER_21);
    // The file is stored; the note no longer points at a button that isn't there.
    expect(upload.textContent).toContain("or save it to Photos only.");
    expect(upload.textContent).not.toContain("press Upload photo again");
  });

  it("never picks a photo kept in Photos only, even if it would fit here", async () => {
    const pickerFake = vi.fn(async (query: PhotoPickerQuery) =>
      pickerResponse(
        query.includeId === 50
          ? [pickerOption(50, { alt_text: "Synthetic Canopy" }), HARBOR]
          : [HARBOR],
        query.slot,
      ),
    );
    const api = makeApi(pickerFake);
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [conflict] });
    const onChange = vi.fn();
    render(<Harness api={api} slot="reward_item" altHint="Synthetic Canopy" onChange={onChange} />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["a"], "canopy.jpg", { type: "image/jpeg" })] },
    });
    answerRest(upload, "Yes");
    fireEvent.click(
      await within(upload).findByRole("button", { name: "Save to Photos only (can't go here)" }),
    );
    const note = await screen.findByTestId("photo-picker-upload-note");
    expect(note.textContent).toContain("Your photo is saved in Photos only.");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
  });

  it("links each warning and error to its question for screen readers", async () => {
    const api = makeApi();
    api.checkMediaUpload.mockResolvedValue({ slot: "reward_item", conflicts: [conflict] });
    const upload = await openUpload(api);
    answer("Are there people in the photo?", "Yes", upload);
    answer("Could anyone in it be under 21?", "Yes", upload);
    const warning = await within(upload).findByTestId("answer-warning-minors");
    const group = within(upload).getByRole("radiogroup", {
      name: "Could anyone in it be under 21?",
    });
    expect(group.getAttribute("aria-describedby")?.split(" ")).toContain(warning.id);
    expect(group.getAttribute("aria-invalid")).toBeNull();

    fireEvent.click(within(upload).getByTestId("upload-keep-in-photos"));
    const owner = within(upload).getByRole("radiogroup", { name: "Who owns this photo?" });
    await waitFor(() => expect(owner.getAttribute("aria-invalid")).toBe("true"));
    const errorId = owner.getAttribute("aria-describedby")!.split(" ").pop()!;
    expect(document.getElementById(errorId)?.textContent).toBe("Choose who owns the photo.");
  });
});
