// @vitest-environment jsdom
import { useState, type ReactElement, type ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render as renderInDom,
  screen,
  waitFor,
  within,
  type RenderOptions,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { TOBACCO_REFUSAL } from "../lib/mediaAnswers";
import { fakeGetPhotoPicker, pickerOption, pickerResponse } from "../test/photoPicker";
import type { LibraryPhoto, MediaSlotKey, PhotoPickerQuery } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";
import { PhotoPicker } from "./PhotoPicker";
import { UploadQueueProvider } from "./UploadQueueProvider";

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

/** The api the admin's upload tray uses in these tests: the last one made. */
let trayApi: AdminApiClient | null = null;
const onOpenPhoto = vi.fn();

/** The photo as chosen: jsdom can't open pictures, so nothing is shrunk here. */
const sendAsChosen = async (file: File, contentType: string) => ({
  file,
  contentType,
  shrunk: false,
});

/** Every picker sits inside the admin's upload tray, as it does in the shell (slice M-Q1). */
function InTray({ children }: { children: ReactNode }) {
  return (
    <UploadQueueProvider
      api={trayApi!}
      onOpenPhoto={onOpenPhoto}
      pollMs={1}
      maxPollMs={1}
      prepare={sendAsChosen}
    >
      {children}
    </UploadQueueProvider>
  );
}

function render(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  return renderInDom(ui, { wrapper: InTray, ...options });
}

function makeApi(getPhotoPicker = fakeGetPhotoPicker([HARBOR, CREW, LAGER])) {
  const api = {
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
  // The tray asks about every photo in one request; here it reads each from getMediaUpload.
  (api as { getMediaUploads: AdminApiClient["getMediaUploads"] }).getMediaUploads = vi.fn(
    async (ids: string[]) => ({
      media_uploads: await Promise.all(ids.map((id) => api.getMediaUpload(id))),
    }),
  );
  trayApi = api;
  return api;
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
    await openPicker();
    await uploadNewPhoto();

    // The picker closes once the answers are in; the field says why the photo can't go here.
    const note = await screen.findByTestId("photo-picker-upload-note");
    expect(note.textContent).toContain("Your new photo is ready, but it can't be used here.");
    expect(note.textContent).toContain("It may show someone under 21.");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("media-upload-dialog")).toBeNull();
    expect(screen.queryByTestId("photo-picker-dialog")).toBeNull();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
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
    await uploadNewPhoto();
    // The field waits for the new photo; then staff choose an existing one instead.
    await screen.findByTestId("photo-picker-pending");
    const dialog = await openPicker();
    fireEvent.click(
      within(within(dialog).getByTestId("photo-picker-grid")).getByRole("button", {
        name: /Synthetic crew at the dock/,
      }),
    );
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(screen.queryByTestId("photo-picker-pending")).toBeNull();

    const polls = api.getMediaUpload.mock.calls.length;
    ready = true;
    await waitFor(() => expect(api.getMediaUpload.mock.calls.length).toBeGreaterThan(polls));
    await new Promise((r) => setTimeout(r, 20));
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(api.getPhotoPicker).not.toHaveBeenCalledWith(expect.objectContaining({ includeId: 50 }));
    expect(screen.getByTestId("photo-picker-current").textContent).toBe(
      "Synthetic crew at the dock",
    );
    // The new photo is still offered, in the tray.
    expect((await screen.findByTestId("upload-tray-notice")).textContent).toContain(
      "Your photo is ready.",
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
    await openPicker();
    await uploadNewPhoto();
    const unchecked = await screen.findByTestId("photo-picker-upload-unchecked");
    expect(screen.queryByTestId("photo-picker-upload-note")).toBeNull();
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
    expect(checking).toHaveBeenLastCalledWith(true, "checking");

    fail = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Check again" }));
    expect(await screen.findByTestId("photo-picker-cleared")).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(checking).toHaveBeenLastCalledWith(false));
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
    const { unmount } = render(<Harness api={api} onChange={onChange} />);
    return { check, onChange, unmount };
  }

  it("never fills in a field that's gone by the time its new photo's check answers", async () => {
    const { check, onChange, unmount } = setup();
    await openPicker();
    await uploadNewPhoto();
    expect(await screen.findByTestId("photo-picker-checking-upload")).toBeTruthy();
    unmount();
    check.resolve(pickerResponse([pickerOption(50)], "homepage"));
    await new Promise((r) => setTimeout(r, 10));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("drops Checking… when another photo is chosen while the check is out", async () => {
    const { check, onChange } = setup();
    await openPicker();
    await uploadNewPhoto();
    await screen.findByTestId("photo-picker-checking-upload");
    const dialog = await openPicker();
    fireEvent.click(
      within(within(dialog).getByTestId("photo-picker-grid")).getByRole("button", {
        name: /Synthetic crew at the dock/,
      }),
    );
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(screen.queryByTestId("photo-picker-checking-upload")).toBeNull();
    check.resolve(pickerResponse([pickerOption(50)], "homepage"));
    await new Promise((r) => setTimeout(r, 10));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });
});

describe("PhotoPicker: photos waiting for approval (slice M-Rights)", () => {
  it("says loudly when the record's photo isn't approved for the live site yet", async () => {
    const waiting = pickerOption(7, {
      alt_text: "Synthetic supplier crate",
      waiting_for_approval: true,
      hidden_only: true,
    });
    const api = makeApi(fakeGetPhotoPicker([waiting, HARBOR]));
    render(<Harness api={api} slot="reward_item" initial={7} />);

    const badge = await screen.findByTestId("photo-picker-waiting");
    expect(badge.textContent).toContain("Waiting for photo approval");
    expect(badge.textContent).toContain("keep this hidden");
    // The tile in the picker says it too.
    const dialog = await openPicker();
    expect(within(dialog).getByTestId("photo-picker-grid").textContent).toContain(
      "Waiting for approval",
    );
  });

  it("shows no badge for an approved photo", async () => {
    render(<Harness api={makeApi()} initial={1} />);
    await screen.findByText("Synthetic harbor at dawn");
    expect(screen.queryByTestId("photo-picker-waiting")).toBeNull();
  });

  it("warns about a photo waiting for approval at the owner question, without stopping the upload", async () => {
    const HOLD =
      "Only the Owner or a marketing lead can approve this photo for the live site. You can still use it, but the Rewards item stays hidden on the live site until they approve it.";
    const api = makeApi();
    api.checkMediaUpload.mockImplementation(
      async (input: { answers: { license_status?: string } }) => ({
        slot: "reward_item",
        conflicts:
          input.answers.license_status === "needs_rights"
            ? [{ question: "owner", message: HOLD, reasons: [], hold: true }]
            : [],
      }),
    );
    render(<Harness api={api} slot="reward_item" altHint="Synthetic Canopy" />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "canopy.jpg", { type: "image/jpeg" })] },
    });
    answer("Are there people in the photo?", "No people", upload);
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Who owns this photo?", "Not sure", upload);

    const warning = await within(upload).findByTestId("answer-warning-owner");
    expect(warning.textContent).toBe(HOLD);
    expect(within(upload).queryByTestId("upload-slot-conflict")).toBeNull();
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalled());
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-1",
      expect.objectContaining({ license_status: "needs_rights" }),
      expect.not.objectContaining({ keepInPhotos: true }),
    );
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
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();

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

  it("shows the server's refusal in the tray and at the field, if the form's check was skipped", async () => {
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
    const failed = await screen.findByTestId("photo-picker-upload-failed");
    expect(failed.textContent).toContain(UNDER_21);
    const row = within(screen.getByTestId("upload-tray")).getByTestId("upload-row");
    expect(row.getAttribute("data-status")).toBe("conflict");
    expect(row.textContent).toContain(UNDER_21);
    expect(within(row).getByRole("button", { name: "Save to Photos only" })).toBeTruthy();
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

  it("stops the last check when closed mid-check, locks the form meanwhile, and finishes nothing", async () => {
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
    fireEvent.click(within(upload).getByRole("button", { name: "Answer later" }));
    expect(signal?.aborted).toBe(true);
    pending.resolve({ slot: "reward_item", conflicts: [] });
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    // The photo itself keeps uploading; the tray asks for the answers.
    const row = within(screen.getByTestId("upload-tray")).getByTestId("upload-row");
    await waitFor(() => expect(row.getAttribute("data-status")).toBe("sent"));
    expect(within(row).getByRole("button", { name: "Answer questions" })).toBeTruthy();
  });

  it("finishes nothing when a different photo is chosen while the answers are checked", async () => {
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
    await within(upload).findByText(/You chose a different photo while the answers were checked/);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    expect(upload.textContent).toContain("canopy-b.jpg");
    expect(upload.textContent).not.toContain("canopy-a.jpg");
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
    // The photo that can be used stays chosen.
    expect(upload.textContent).toContain("canopy-a.jpg");
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("asks for a photo when Save to Photos only is pressed with none, and the next check still lands", async () => {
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
    fireEvent.click(within(upload).getByTestId("upload-keep-in-photos"));
    expect(await within(upload).findByText("Choose a photo first.")).toBeTruthy();
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    // The answer that clears it: the warning about the old answer goes at once, and the check
    // about the new one is applied when it lands.
    api.checkMediaUpload.mockImplementationOnce(() => clearing.promise);
    answer("Could anyone in it be under 21?", "No", upload);
    expect(within(upload).queryByTestId("answer-warning-minors")).toBeNull();
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalledTimes(2));
    expect(within(upload).getByTestId("upload-answers").getAttribute("data-spot-check")).toBe(
      "pending",
    );
    clearing.resolve({ slot: "reward_item", conflicts: [] });
    await waitFor(() =>
      expect(within(upload).getByTestId("upload-answers").getAttribute("data-spot-check")).toBe(
        "done",
      ),
    );
    expect(within(upload).getByRole("button", { name: "Upload photo" })).toBeTruthy();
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

  it("lets the tray save a photo the server refused for its spot to Photos only", async () => {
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
    const tray = await screen.findByTestId("upload-tray");
    await waitFor(() =>
      expect(within(tray).getByTestId("upload-row").getAttribute("data-status")).toBe("conflict"),
    );
    fireEvent.click(within(tray).getByRole("button", { name: "Save to Photos only" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    expect(api.finalizeMediaUpload).toHaveBeenLastCalledWith(
      "up-1",
      expect.anything(),
      expect.objectContaining({ keepInPhotos: true }),
    );
    // The same stored file: it isn't sent again.
    expect(api.sendFileToStorage).toHaveBeenCalledTimes(1);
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
    expect(note.textContent).toContain("Your new photo is saved in Photos only.");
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

describe("PhotoPicker field: a new photo on its way (slice M-Q1)", () => {
  /** The server says "processing" until the test lets the photo be ready. */
  function slowApi() {
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        pickerResponse(
          query.includeId === 50
            ? [pickerOption(50, { alt_text: "Synthetic new crew photo" }), HARBOR, CREW]
            : [HARBOR, CREW],
          query.slot,
        ),
      ),
    );
    const state = { ready: false };
    api.getMediaUpload.mockImplementation(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: state.ready ? "ready" : "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: libraryPhoto(50, "Synthetic new crew photo"),
    }));
    return { api, state };
  }

  /** A form that holds Save while the field checks or waits, with a Reset to another photo. */
  function Form({ api, onSaveHeld }: { api: AdminApiClient; onSaveHeld: (held: boolean) => void }) {
    const [value, setValue] = useState<number | null>(null);
    return (
      <>
        <PhotoPicker
          api={api}
          slot="homepage"
          label="Team photo"
          value={value}
          onChange={(id) => setValue(id)}
          onCheckingChange={onSaveHeld}
        />
        <button type="button" onClick={() => setValue(2)}>
          Reset
        </button>
      </>
    );
  }

  it("shows the photo on its way, holds Save, then fills in and lets Save go", async () => {
    const { api, state } = slowApi();
    const held = vi.fn();
    render(<Form api={api} onSaveHeld={held} />);
    await openPicker();
    await uploadNewPhoto();
    // The picker closes; the field waits, without a second progress bar.
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    const pending = await screen.findByTestId("photo-picker-pending");
    expect(pending.textContent).toContain("Save waits until then");
    expect(screen.getByTestId("photo-picker").querySelector("[role='progressbar']")).toBeNull();
    expect(held).toHaveBeenLastCalledWith(true, "uploading");

    state.ready = true;
    await waitFor(() =>
      expect(screen.getByTestId("photo-picker-current").textContent).toBe(
        "Synthetic new crew photo",
      ),
    );
    expect(screen.queryByTestId("photo-picker-pending")).toBeNull();
    expect(held).toHaveBeenLastCalledWith(false);
    // The form took it, so the tray doesn't offer it in Photos.
    expect(screen.queryByTestId("upload-tray-notice")).toBeNull();
    expect(screen.getByTestId("upload-tray").textContent).toContain("Ready, added to the form");
  });

  it("leaves the field alone when its photo changed meanwhile, and offers the new one in Photos", async () => {
    const { api, state } = slowApi();
    render(<Form api={api} onSaveHeld={vi.fn()} />);
    await openPicker();
    await uploadNewPhoto();
    await screen.findByTestId("photo-picker-pending");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-pending")).toBeNull());
    state.ready = true;
    const notice = await screen.findByTestId("upload-tray-notice");
    expect(notice.textContent).toContain("Your photo is ready.");
    fireEvent.click(within(notice).getByRole("button", { name: "Open in Photos" }));
    expect(onOpenPhoto).toHaveBeenLastCalledWith(50, expect.any(Function));
    expect(api.getPhotoPicker).not.toHaveBeenCalledWith(expect.objectContaining({ includeId: 50 }));
  });

  it("offers the photo in Photos when the form was closed before it was ready", async () => {
    const { api, state } = slowApi();
    function Screen() {
      const [open, setOpen] = useState(true);
      return (
        <>
          {open && <Harness api={api} />}
          <button type="button" onClick={() => setOpen(false)}>
            Close form
          </button>
        </>
      );
    }
    render(<Screen />);
    await openPicker();
    await uploadNewPhoto();
    await screen.findByTestId("photo-picker-pending");
    fireEvent.click(screen.getByRole("button", { name: "Close form" }));
    expect(screen.queryByTestId("photo-picker")).toBeNull();
    state.ready = true;
    expect((await screen.findByTestId("upload-tray-notice")).textContent).toContain(
      "Your photo is ready.",
    );
  });

  it("asks for the answers from the field when the questions were closed early", async () => {
    const { api } = slowApi();
    render(<Harness api={api} />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "crew.jpg", { type: "image/jpeg" })] },
    });
    fireEvent.click(within(upload).getByRole("button", { name: "Answer later" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    // The picker is still open; the tray asks for the answers, and answering hands the photo
    // to the field.
    const ask = await within(screen.getByTestId("upload-tray")).findByRole("button", {
      name: "Answer questions",
    });
    fireEvent.click(ask);
    const again = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(
      within(again).getByLabelText("Describe the photo for people who can't see it"),
      {
        target: { value: "Synthetic new crew photo" },
      },
    );
    answer("Is this an old photo for the history pages?", "No", again);
    answer("Does this photo show alcohol?", "No", again);
    answer("Does it show tobacco or vaping?", "No", again);
    answer("Are there people in the photo?", "No people", again);
    answer("Who owns this photo?", "Not sure", again);
    fireEvent.click(within(again).getByRole("button", { name: "Upload photo" }));
    await screen.findByTestId("photo-picker-pending");
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
  });
});

describe("PhotoPicker field: the record or rule changes mid-upload (slice M-Q1 review)", () => {
  function slowApi() {
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        pickerResponse(
          query.includeId === 50
            ? [pickerOption(50, { alt_text: "Synthetic new crew photo" }), HARBOR]
            : [HARBOR],
          query.slot,
        ),
      ),
    );
    const state = { ready: false };
    api.getMediaUpload.mockImplementation(async () => ({
      media_upload: {
        id: "up-1",
        purpose: "create",
        status: state.ready ? "ready" : "processing",
        refusal_reason: null,
        media_asset_id: 50,
      },
      media_asset: libraryPhoto(50, "Synthetic new crew photo"),
    }));
    return { api, state };
  }

  function answerUpload(upload: HTMLElement) {
    fireEvent.change(
      within(upload).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic new crew photo" } },
    );
    const maybe = (question: string, option: string) => {
      if (within(upload).queryByRole("radiogroup", { name: question })) {
        answer(question, option, upload);
      }
    };
    maybe("Which website is this photo for?", "Ambros");
    maybe("Is this an old photo for the history pages?", "No");
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Are there people in the photo?", "No people", upload);
    answer("Who owns this photo?", "Not sure", upload);
  }

  it("doesn't fill an event's photo after it switched from 21+ to all ages", async () => {
    const { api, state } = slowApi();
    const onChange = vi.fn();
    function EventForm() {
      const [adults, setAdults] = useState(true);
      const [value, setValue] = useState<number | null>(null);
      return (
        <>
          <PhotoPicker
            api={api}
            slot={adults ? "event_21" : "event"}
            label="Event photo"
            value={value}
            recordKey="new"
            onChange={(id) => {
              setValue(id);
              onChange(id);
            }}
          />
          <button type="button" onClick={() => setAdults(false)}>
            All ages
          </button>
        </>
      );
    }
    render(<EventForm />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "tasting.jpg", { type: "image/jpeg" })] },
    });
    answerUpload(upload);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await screen.findByTestId("photo-picker-pending");
    fireEvent.click(screen.getByRole("button", { name: "All ages" }));
    state.ready = true;
    expect((await screen.findByTestId("upload-tray-notice")).textContent).toContain(
      "Your photo is ready.",
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
  });

  it("doesn't put brand A's photo, answered later, on brand B", async () => {
    const { api, state } = slowApi();
    const onChange = vi.fn();
    function BrandForm() {
      const [brandId, setBrandId] = useState(1);
      const [values, setValues] = useState<Record<number, number | null>>({ 1: null, 2: null });
      return (
        <>
          <PhotoPicker
            api={api}
            slot="brand"
            brandId={brandId}
            label="Logo"
            value={values[brandId] ?? null}
            onChange={(id) => {
              setValues((current) => ({ ...current, [brandId]: id }));
              onChange(brandId, id);
            }}
          />
          <button type="button" onClick={() => setBrandId(2)}>
            Open brand B
          </button>
        </>
      );
    }
    render(<BrandForm />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "logo.jpg", { type: "image/jpeg" })] },
    });
    fireEvent.click(within(upload).getByRole("button", { name: "Answer later" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    // Brand B opens in the same form; then the questions are answered from the tray.
    fireEvent.click(screen.getByRole("button", { name: "Open brand B" }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-pending")).toBeNull());
    fireEvent.click(
      await within(screen.getByTestId("upload-tray")).findByRole("button", {
        name: "Answer questions",
      }),
    );
    const again = await screen.findByTestId("media-upload-dialog");
    answerUpload(again);
    fireEvent.click(within(again).getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    state.ready = true;
    expect((await screen.findByTestId("upload-tray-notice")).textContent).toContain(
      "Your photo is ready.",
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
  });

  it("closes the picker as soon as a new photo is asked for, so the questions are the only sheet", async () => {
    const { api } = slowApi();
    render(<Harness api={api} />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    await screen.findByTestId("media-upload-dialog");
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    fireEvent.change(
      within(screen.getByTestId("media-upload-dialog")).getByTestId("photo-file-input"),
      { target: { files: [new File(["synthetic"], "crew.jpg", { type: "image/jpeg" })] } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Answer later" }));
    // The field asks for the answers too, and its button works with nothing over it.
    const pending = await screen.findByTestId("photo-picker-pending");
    expect(pending.textContent).toContain("waiting for its answers");
    fireEvent.click(within(pending).getByRole("button", { name: "Answer questions" }));
    expect(await screen.findByTestId("media-upload-dialog")).toBeTruthy();
  });
});

describe("PhotoPicker field: a rule change releases a new photo (slice M-Q1 review 2)", () => {
  function EventForm({
    api,
    onChange,
    onHold,
  }: {
    api: AdminApiClient;
    onChange: (id: number | null) => void;
    onHold: (held: boolean) => void;
  }) {
    const [adults, setAdults] = useState(true);
    const [value, setValue] = useState<number | null>(null);
    return (
      <>
        <PhotoPicker
          api={api}
          slot={adults ? "event_21" : "event"}
          label="Event photo"
          value={value}
          recordKey="new"
          onCheckingChange={onHold}
          onChange={(id) => {
            setValue(id);
            onChange(id);
          }}
        />
        <button type="button" onClick={() => setAdults(false)}>
          All ages
        </button>
      </>
    );
  }

  function answerAll(upload: HTMLElement) {
    fireEvent.change(
      within(upload).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic tasting" } },
    );
    if (within(upload).queryByRole("radiogroup", { name: "Which website is this photo for?" })) {
      answer("Which website is this photo for?", "Ambros", upload);
    }
    if (
      within(upload).queryByRole("radiogroup", {
        name: "Is this an old photo for the history pages?",
      })
    ) {
      answer("Is this an old photo for the history pages?", "No", upload);
    }
    answer("Does this photo show alcohol?", "No", upload);
    answer("Does it show tobacco or vaping?", "No", upload);
    answer("Are there people in the photo?", "No people", upload);
    answer("Who owns this photo?", "Not sure", upload);
  }

  async function startUpload() {
    fireEvent.click(screen.getByTestId("photo-picker-choose"));
    const picker = await screen.findByTestId("photo-picker-dialog");
    await within(picker).findByTestId("photo-picker-grid");
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.change(within(upload).getByTestId("photo-file-input"), {
      target: { files: [new File(["synthetic"], "tasting.jpg", { type: "image/jpeg" })] },
    });
    return upload;
  }

  it("fills nothing when the event goes all ages while the new photo's check is out, and lets Save go", async () => {
    const check = deferred<ReturnType<typeof pickerResponse>>();
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        query.includeId === 50 ? check.promise : pickerResponse([HARBOR], query.slot),
      ),
    );
    const onChange = vi.fn();
    const onHold = vi.fn();
    render(<EventForm api={api} onChange={onChange} onHold={onHold} />);
    const upload = await startUpload();
    answerAll(upload);
    fireEvent.click(within(upload).getByRole("button", { name: "Upload photo" }));
    await screen.findByTestId("photo-picker-checking-upload");
    expect(onHold).toHaveBeenLastCalledWith(true, "checking");
    fireEvent.click(screen.getByRole("button", { name: "All ages" }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-checking-upload")).toBeNull());
    await waitFor(() => expect(onHold).toHaveBeenLastCalledWith(false));
    check.resolve(
      pickerResponse([pickerOption(50, { alt_text: "Synthetic tasting" })], "event_21"),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("photo-picker-current").textContent).toBe("No photo");
  });

  it("releases Save when the rule changes while the photo waits for its answers", async () => {
    const api = makeApi();
    const onHold = vi.fn();
    render(<EventForm api={api} onChange={vi.fn()} onHold={onHold} />);
    const upload = await startUpload();
    fireEvent.click(within(upload).getByRole("button", { name: "Answer later" }));
    await screen.findByTestId("photo-picker-pending");
    await waitFor(() => expect(onHold).toHaveBeenLastCalledWith(true, "answers"));
    fireEvent.click(screen.getByRole("button", { name: "All ages" }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-pending")).toBeNull());
    await waitFor(() => expect(onHold).toHaveBeenLastCalledWith(false));
  });
});

describe("PhotoPicker field: CodeRabbit review (slice M-Q1)", () => {
  it("offers Check again, and lets Save go, when the new photo's check never answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = makeApi(
        vi.fn(async (query: PhotoPickerQuery) =>
          query.includeId === 50
            ? new Promise<never>(() => {})
            : pickerResponse([HARBOR], query.slot),
        ),
      );
      const held = vi.fn();
      function Form() {
        const [value, setValue] = useState<number | null>(null);
        return (
          <PhotoPicker
            api={api}
            slot="homepage"
            label="Team photo"
            value={value}
            onChange={(id) => setValue(id)}
            onCheckingChange={held}
          />
        );
      }
      render(<Form />);
      await openPicker();
      await uploadNewPhoto();
      await screen.findByTestId("photo-picker-checking-upload");
      expect(held).toHaveBeenLastCalledWith(true, "checking");
      await vi.advanceTimersByTimeAsync(15_000);
      const unchecked = await screen.findByTestId("photo-picker-upload-unchecked");
      expect(within(unchecked).getByRole("button", { name: "Check again" })).toBeTruthy();
      await waitFor(() => expect(held).toHaveBeenLastCalledWith(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("only marks a photo added to the form once the form takes it; otherwise the tray offers it", async () => {
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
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
      ),
    );
    render(<Harness api={api} />);
    await openPicker();
    await uploadNewPhoto();
    await screen.findByTestId("photo-picker-upload-note");
    const tray = screen.getByTestId("upload-tray");
    await waitFor(() => expect(within(tray).getByTestId("upload-tray-notice")).toBeTruthy());
    expect(tray.textContent).not.toContain("added to the form");
    expect(within(tray).getByRole("button", { name: "Open" })).toBeTruthy();
  });

  it("puts keyboard focus back on the field when the questions close", async () => {
    const api = makeApi();
    render(<Harness api={api} />);
    await openPicker();
    fireEvent.click(screen.getByTestId("photo-picker-upload"));
    const upload = await screen.findByTestId("media-upload-dialog");
    fireEvent.click(within(upload).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("media-upload-dialog")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("photo-picker-choose"));
  });

  it("says what can be done about a photo that didn't make it", async () => {
    const cases: [string, Partial<Mocks>, string][] = [
      [
        "a refusal",
        {
          startMediaUpload: vi.fn().mockRejectedValue(
            new AdminApiError({
              status: 422,
              error: "validation_failed",
              code: "invalid_upload",
              message: "Photos can be up to 25 MB.",
            }),
          ),
        },
        "Choose another file.",
      ],
      [
        "connection trouble",
        {
          startMediaUpload: vi.fn().mockRejectedValue(
            new AdminApiError({
              status: 0,
              error: "upload_failed",
              code: "x",
              message: "Offline.",
            }),
          ),
        },
        "Retry it in the uploads box",
      ],
    ];
    for (const [, overrides, words] of cases) {
      const api = Object.assign(makeApi(), overrides);
      const view = render(<Harness api={api} />);
      await openPicker();
      await uploadNewPhoto();
      expect((await screen.findByTestId("photo-picker-upload-failed")).textContent).toContain(
        words,
      );
      view.unmount();
    }
  });
});

describe("PhotoPicker field: the photo goes back to the tray (Neon round 6)", () => {
  it("gives the photo back when the form closes mid-check: Open, and no 'added to the form'", async () => {
    const check = deferred<ReturnType<typeof pickerResponse>>();
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) =>
        query.includeId === 50 ? check.promise : pickerResponse([HARBOR], query.slot),
      ),
    );
    function Screen() {
      const [open, setOpen] = useState(true);
      return (
        <>
          {open && <Harness api={api} />}
          <button type="button" onClick={() => setOpen(false)}>
            Close form
          </button>
        </>
      );
    }
    render(<Screen />);
    await openPicker();
    await uploadNewPhoto();
    await screen.findByTestId("photo-picker-checking-upload");
    const tray = screen.getByTestId("upload-tray");
    await waitFor(() => expect(tray.textContent).toContain("added to the form"));
    fireEvent.click(screen.getByRole("button", { name: "Close form" }));
    await waitFor(() => expect(tray.textContent).not.toContain("added to the form"));
    expect(within(tray).getByRole("button", { name: "Open" })).toBeTruthy();
    expect(within(tray).getByTestId("upload-tray-notice")).toBeTruthy();
    check.resolve(pickerResponse([pickerOption(50)], "homepage"));
  });

  it("takes the photo again when Check again works", async () => {
    let fail = true;
    const api = makeApi(
      vi.fn(async (query: PhotoPickerQuery) => {
        if (query.includeId === 50 && fail) throw new Error("offline");
        return pickerResponse(
          query.includeId === 50
            ? [pickerOption(50, { alt_text: "Synthetic new crew photo" }), HARBOR]
            : [HARBOR],
          query.slot,
        );
      }),
    );
    render(<Harness api={api} />);
    await openPicker();
    await uploadNewPhoto();
    const unchecked = await screen.findByTestId("photo-picker-upload-unchecked");
    const tray = screen.getByTestId("upload-tray");
    // Given back while it couldn't be checked: the tray offers it.
    await waitFor(() => expect(within(tray).getByRole("button", { name: "Open" })).toBeTruthy());
    fail = false;
    fireEvent.click(within(unchecked).getByRole("button", { name: "Check again" }));
    await waitFor(() =>
      expect(screen.getByTestId("photo-picker-current").textContent).toBe(
        "Synthetic new crew photo",
      ),
    );
    await waitFor(() => expect(tray.textContent).toContain("added to the form"));
    expect(within(tray).queryByRole("button", { name: "Open" })).toBeNull();
    expect(within(tray).queryByTestId("upload-tray-notice")).toBeNull();
  });
});
