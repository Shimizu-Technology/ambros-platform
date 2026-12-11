// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { LibraryPhoto, MediaLibraryAccess, MediaUploadCheckInput } from "../types/admin";
import { scrollLockCount, unlockScroll } from "../ui";
import type { UploadRequest } from "./MediaUploadDialog";
import { UploadQueueProvider, useUploadQueue } from "./UploadQueueProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

const LIBRARY: MediaLibraryAccess = {
  view_library: true,
  manage_library: true,
  clear_rights: true,
  can_upload: true,
  upload_slots: [],
  places: [],
};

/** Staff outside the library: one spot on one island. */
const SPOT: MediaLibraryAccess = {
  ...LIBRARY,
  view_library: false,
  manage_library: false,
  clear_rights: false,
  upload_slots: [
    { key: "island_hero", label: "Island main photo", branches: [{ id: 1, name: "Guam" }] },
  ],
};

const UNDER_21 = "Photos for the island page can't show anyone who might be under 21.";

type Mocks = Record<
  "startMediaUpload" | "sendFileToStorage" | "finalizeMediaUpload" | "checkMediaUpload",
  Mock
>;

function makeApi() {
  let next = 0;
  return {
    startMediaUpload: vi.fn(async () => {
      next += 1;
      return {
        media_upload: {
          id: `up-${next}`,
          purpose: "create",
          status: "pending",
          refusal_reason: null,
          media_asset_id: null,
        },
        upload: { url: "https://storage.example.test/", fields: {} },
      };
    }),
    sendFileToStorage: vi.fn(async () => undefined),
    finalizeMediaUpload: vi.fn(async (id: string) => ({
      media_upload: {
        id,
        purpose: "create",
        status: "processing",
        refusal_reason: null,
        media_asset_id: 1,
      },
      media_asset: null,
    })),
    getMediaUploads: vi.fn(async () => ({ media_uploads: [] })),
    // The spot refuses anyone who may be under 21.
    checkMediaUpload: vi.fn(async (input: MediaUploadCheckInput) => ({
      slot: input.slot,
      conflicts: input.answers.shows_minors
        ? [{ question: "minors", message: UNDER_21, reasons: [] }]
        : [],
    })),
  } as unknown as AdminApiClient & Mocks;
}

function open(api: AdminApiClient, request: UploadRequest) {
  let context: ReturnType<typeof useUploadQueue> = null;
  function Grab() {
    context = useUploadQueue();
    return null;
  }
  render(
    <UploadQueueProvider
      api={api}
      onOpenPhoto={vi.fn()}
      pollMs={1}
      maxPollMs={1}
      checkDelayMs={0}
      prepare={async (file, contentType) => ({ file, contentType, shrunk: false })}
    >
      <Grab />
    </UploadQueueProvider>,
  );
  act(() => {
    context!.openUploader(request);
  });
  lastQueue = context!.queue;
  return screen.getByTestId("media-upload-dialog");
}

/** The queue behind the last dialog opened. */
let lastQueue: NonNullable<ReturnType<typeof useUploadQueue>>["queue"] | null = null;

/** Each finalized upload's description, by the file it was sent for. */
function altsByFile(api: AdminApiClient & Mocks): Record<string, string> {
  const ids = new Map(
    api.startMediaUpload.mock.calls.map((call, index) => [`up-${index + 1}`, call[0].filename]),
  );
  return Object.fromEntries(
    api.finalizeMediaUpload.mock.calls.map((call) => [ids.get(call[0]), call[1].alt_text]),
  );
}

function choose(dialog: HTMLElement, names: string[]) {
  fireEvent.change(within(dialog).getByTestId("photo-file-input"), {
    target: { files: names.map((name) => new File(["synthetic"], name, { type: "image/jpeg" })) },
  });
}

function answer(scope: HTMLElement, question: string, option: string) {
  fireEvent.click(
    within(within(scope).getByRole("radiogroup", { name: question })).getByRole("radio", {
      name: option,
    }),
  );
}

function answerAll(dialog: HTMLElement, { site = true } = {}) {
  answer(dialog, "Are there people in the photo?", "No people");
  answer(dialog, "Does this photo show alcohol?", "No");
  answer(dialog, "Does it show tobacco or vaping?", "No");
  if (site) answer(dialog, "Which website is this photo for?", "Ambros");
  answer(dialog, "Is this an old photo for the history pages?", "No");
  answer(dialog, "Who owns this photo?", "Not sure");
}

function finalizedAlts(api: AdminApiClient & Mocks) {
  return api.finalizeMediaUpload.mock.calls.map((call) => call[1].alt_text as string).sort();
}

describe("MediaUploadDialog: several photos at once (slice M-Q1)", () => {
  it("answers once for every photo, with one label as each photo's description", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    expect((within(dialog).getByTestId("photo-file-input") as HTMLInputElement).multiple).toBe(
      true,
    );
    choose(dialog, ["dock-1.jpg", "dock-2.jpg", "dock-3.jpg"]);
    expect(within(dialog).getAllByTestId("upload-photo")).toHaveLength(3);
    expect(within(dialog).getByTestId("upload-answers-scope").textContent).toContain(
      "These answers apply to all 3 photos",
    );
    // Sending starts at once, before any answer.
    await waitFor(() => expect(api.startMediaUpload).toHaveBeenCalledTimes(3));
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload 3 photos" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(3));
    expect(finalizedAlts(api)).toEqual([
      "Synthetic crates at the dock",
      "Synthetic crates at the dock",
      "Synthetic crates at the dock",
    ]);
    expect(screen.queryByTestId("media-upload-dialog")).toBeNull();
  });

  it("gives one photo its own answers, starting from the shared ones, and back again", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    choose(dialog, ["dock-1.jpg", "dock-2.jpg"]);
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    const second = within(dialog).getAllByTestId("upload-photo")[1]!;
    fireEvent.click(within(second).getByRole("button", { name: "Different answers" }));
    expect(within(dialog).getByTestId("upload-answers-scope").textContent).toContain(
      "Answers for dock-2.jpg only",
    );
    // It starts from the shared answers.
    const own = within(dialog).getByLabelText(
      "Describe the photo for people who can't see it",
    ) as HTMLTextAreaElement;
    expect(own.value).toBe("Synthetic crates at the dock");
    fireEvent.change(own, { target: { value: "Synthetic forklift at the dock" } });
    expect(within(second).getByRole("button", { name: "Own answers" })).toBeTruthy();
    // Back to the shared answers: they weren't changed by the photo's own.
    fireEvent.click(within(second).getByRole("button", { name: "Own answers" }));
    expect(
      (within(dialog).getByLabelText("What's in these photos?") as HTMLTextAreaElement).value,
    ).toBe("Synthetic crates at the dock");
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload 2 photos" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    // Each photo's own upload carries its own description.
    expect(altsByFile(api)).toEqual({
      "dock-1.jpg": "Synthetic crates at the dock",
      "dock-2.jpg": "Synthetic forklift at the dock",
    });
  });

  it("drops a photo's own answers with “Use the shared answers”", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    choose(dialog, ["dock-1.jpg", "dock-2.jpg"]);
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    const first = within(dialog).getAllByTestId("upload-photo")[0]!;
    fireEvent.click(within(first).getByRole("button", { name: "Different answers" }));
    fireEvent.change(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic something else" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Use the shared answers" }));
    expect(within(first).getByRole("button", { name: "Different answers" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload 2 photos" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    expect(finalizedAlts(api)).toEqual([
      "Synthetic crates at the dock",
      "Synthetic crates at the dock",
    ]);
  });

  it("shows a photo's own answers that need fixing before anything is finished", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    choose(dialog, ["dock-1.jpg", "dock-2.jpg"]);
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    const second = within(dialog).getAllByTestId("upload-photo")[1]!;
    fireEvent.click(within(second).getByRole("button", { name: "Different answers" }));
    fireEvent.change(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "IMG_2041.jpg" } },
    );
    // Back on the shared answers when Upload is pressed: the form moves to the photo to fix.
    fireEvent.click(within(second).getByRole("button", { name: "Own answers" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload 2 photos" }));
    expect(
      await within(dialog).findByText("Describe what's in the photo, not its file name."),
    ).toBeTruthy();
    expect(within(dialog).getByTestId("upload-answers-scope").textContent).toContain(
      "Answers for dock-2.jpg only",
    );
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("checks each set of answers against the spot and marks the photo that can't go there", async () => {
    const api = makeApi();
    const dialog = open(api, { access: SPOT, multiple: true });
    choose(dialog, ["pier-1.jpg", "pier-2.jpg"]);
    // The one spot and island are chosen for them; the photos start on their way there.
    await waitFor(() =>
      expect(api.startMediaUpload).toHaveBeenCalledWith(
        expect.objectContaining({ slot: "island_hero", branchId: 1 }),
        expect.any(AbortSignal),
      ),
    );
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic pier at noon" },
    });
    const second = within(dialog).getAllByTestId("upload-photo")[1]!;
    fireEvent.click(within(second).getByRole("button", { name: "Different answers" }));
    answer(dialog, "Are there people in the photo?", "Yes");
    answer(dialog, "Could anyone in it be under 21?", "Yes");
    expect((await within(dialog).findByTestId("answer-warning-minors")).textContent).toBe(UNDER_21);
    // Each distinct set of answers is checked once.
    await waitFor(() =>
      expect(api.checkMediaUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          slot: "island_hero",
          answers: expect.objectContaining({ shows_minors: true }),
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(api.checkMediaUpload).toHaveBeenCalledWith(
      expect.objectContaining({ answers: expect.objectContaining({ shows_minors: false }) }),
      expect.any(AbortSignal),
    );
    // (The form re-renders when it becomes blocked: look the photos up again.)
    expect(within(dialog).getAllByTestId("upload-photo")[1]!.textContent).toContain(
      "Can't go here with these answers.",
    );
    const first = within(dialog).getAllByTestId("upload-photo")[0]!;
    expect(first.textContent).not.toContain("Can't go here");
    // Back on the shared answers, the batch still can't be finished as it is.
    fireEvent.click(
      within(within(dialog).getAllByTestId("upload-photo")[1]!).getByRole("button", {
        name: "Own answers",
      }),
    );
    expect(within(dialog).queryByTestId("answer-warning-minors")).toBeNull();
    expect(within(dialog).getByTestId("upload-slot-conflict").textContent).toContain(
      "Some of these photos can't be used here (Island main photo).",
    );
    expect(within(dialog).queryByRole("button", { name: "Upload 2 photos" })).toBeNull();
    fireEvent.click(within(dialog).getByTestId("upload-keep-in-photos"));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    // Only the photo that can't go here is kept in Photos; the other goes to its spot.
    const byKeep = api.finalizeMediaUpload.mock.calls.map((call) => call[2].keepInPhotos).sort();
    expect(byKeep).toEqual([false, true]);
  });

  it("replaces only the photo that can't go here with “Choose a different photo”", async () => {
    const api = makeApi();
    const dialog = open(api, { access: SPOT, multiple: true });
    choose(dialog, ["pier-1.jpg", "pier-2.jpg"]);
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic pier at noon" },
    });
    fireEvent.click(
      within(within(dialog).getAllByTestId("upload-photo")[1]!).getByRole("button", {
        name: "Different answers",
      }),
    );
    answer(dialog, "Are there people in the photo?", "Yes");
    answer(dialog, "Could anyone in it be under 21?", "Yes");
    await within(dialog).findByTestId("answer-warning-minors");
    fireEvent.click(within(dialog).getByTestId("upload-choose-different"));
    choose(dialog, ["pier-3.jpg"]);
    const names = within(dialog)
      .getAllByTestId("upload-photo")
      .map((tile) => tile.textContent ?? "");
    expect(names.some((name) => name.includes("pier-1.jpg"))).toBe(true);
    expect(names.some((name) => name.includes("pier-2.jpg"))).toBe(false);
    expect(names.some((name) => name.includes("pier-3.jpg"))).toBe(true);
  });

  it("rejoins the shared answers when a photo's own were opened but never changed", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    choose(dialog, ["dock-1.jpg", "dock-2.jpg"]);
    const tile = () => within(dialog).getAllByTestId("upload-photo")[1]!;
    fireEvent.click(within(tile()).getByRole("button", { name: "Different answers" }));
    fireEvent.click(within(tile()).getByRole("button", { name: "Own answers" }));
    expect(within(tile()).getByRole("button", { name: "Different answers" })).toBeTruthy();
    // Shared answers given afterwards reach both photos.
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload 2 photos" }));
    await waitFor(() => expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2));
    expect(finalizedAlts(api)).toEqual([
      "Synthetic crates at the dock",
      "Synthetic crates at the dock",
    ]);
  });

  it("takes one photo at a time for a single spot, the new one in the old one's place", async () => {
    const api = makeApi();
    const dialog = open(api, {
      access: LIBRARY,
      presetSlot: { key: "island_hero", label: "Island main photo", branchId: 1 },
      presetAnswers: { site: "ambros" },
      siteDecided: true,
    });
    expect((within(dialog).getByTestId("photo-file-input") as HTMLInputElement).multiple).toBe(
      false,
    );
    choose(dialog, ["pier-1.jpg"]);
    choose(dialog, ["pier-2.jpg"]);
    expect(within(dialog).getAllByTestId("upload-photo")).toHaveLength(1);
    expect(dialog.textContent).toContain("pier-2.jpg");
    expect(dialog.textContent).not.toContain("pier-1.jpg");
    expect(within(dialog).queryByTestId("upload-answers-scope")).toBeNull();
    expect(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
    ).toBeTruthy();
  });

  it("finishes nothing when the island changes while the answers are checked", async () => {
    const api = makeApi();
    const twoIslands: MediaLibraryAccess = {
      ...SPOT,
      upload_slots: [
        {
          key: "island_hero",
          label: "Island main photo",
          branches: [
            { id: 1, name: "Guam" },
            { id: 2, name: "Saipan" },
          ],
        },
      ],
    };
    const dialog = open(api, { access: twoIslands });
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "1" } });
    choose(dialog, ["pier.jpg"]);
    answerAll(dialog);
    fireEvent.change(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic pier at noon" } },
    );
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalled());
    let answerCheck: () => void = () => {};
    api.checkMediaUpload.mockImplementationOnce(
      (input: MediaUploadCheckInput) =>
        new Promise((resolve) => {
          answerCheck = () => resolve({ slot: input.slot, conflicts: [] });
        }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await within(dialog).findByRole("button", { name: /Checking/ });
    fireEvent.change(within(dialog).getByLabelText("Which island?"), { target: { value: "2" } });
    answerCheck();
    expect(
      await within(dialog).findByText(
        /You changed where the photo goes while the answers were checked/,
      ),
    ).toBeTruthy();
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("replacing a photo, a new choice also clears an earlier one that failed (no second replacement)", async () => {
    const api = makeApi();
    api.startMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 0,
        error: "upload_failed",
        code: "api_unreachable",
        message: "Offline.",
      }),
    );
    const replacing = {
      id: 7,
      alt_text: "Synthetic old dock",
      credit: null,
      usage_scope: "open_corporate",
      license_status: "ambros_official",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      shows_minors: false,
    } as unknown as LibraryPhoto;
    const dialog = open(api, { access: LIBRARY, replacing });
    choose(dialog, ["first.jpg"]);
    await waitFor(() =>
      expect(lastQueue!.getSnapshot().items.map((i) => i.status)).toEqual(["failed"]),
    );
    choose(dialog, ["second.jpg"]);
    await waitFor(() =>
      expect(lastQueue!.getSnapshot().items.map((i) => i.name)).toEqual(["second.jpg"]),
    );
  });

  it("keeps the one photo left showing its own answers, ready to edit", async () => {
    const api = makeApi();
    const dialog = open(api, { access: LIBRARY, multiple: true });
    choose(dialog, ["dock-1.jpg", "dock-2.jpg"]);
    answerAll(dialog);
    fireEvent.change(within(dialog).getByLabelText("What's in these photos?"), {
      target: { value: "Synthetic crates at the dock" },
    });
    fireEvent.click(
      within(within(dialog).getAllByTestId("upload-photo")[1]!).getByRole("button", {
        name: "Different answers",
      }),
    );
    fireEvent.change(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic forklift at the dock" } },
    );
    // The other photo goes: the one left keeps its own answers on screen.
    fireEvent.click(within(dialog).getByRole("button", { name: "Take off dock-1.jpg" }));
    await waitFor(() => expect(within(dialog).getAllByTestId("upload-photo")).toHaveLength(1));
    expect(within(dialog).getByTestId("upload-answers-scope").textContent).toContain(
      "Answers for dock-2.jpg only",
    );
    expect(
      (
        within(dialog).getByLabelText(
          "Describe the photo for people who can't see it",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Synthetic forklift at the dock");
    expect(within(dialog).getByRole("button", { name: "Use the shared answers" })).toBeTruthy();
  });

  it("never marks a batch answered when its photos went while the answers were checked", async () => {
    const api = makeApi();
    const dialog = open(api, {
      access: LIBRARY,
      presetSlot: { key: "island_hero", label: "Island main photo", branchId: 1 },
      presetAnswers: { site: "ambros" },
      siteDecided: true,
    });
    choose(dialog, ["pier.jpg"]);
    answerAll(dialog, { site: false });
    fireEvent.change(
      within(dialog).getByLabelText("Describe the photo for people who can't see it"),
      { target: { value: "Synthetic pier at noon" } },
    );
    await waitFor(() => expect(api.checkMediaUpload).toHaveBeenCalled());
    let answerCheck: () => void = () => {};
    api.checkMediaUpload.mockImplementationOnce(
      (input: MediaUploadCheckInput) =>
        new Promise((resolve) => {
          answerCheck = () => resolve({ slot: input.slot, conflicts: [] });
        }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload photo" }));
    await within(dialog).findByRole("button", { name: /Checking/ });
    // Stopped in the tray meanwhile.
    act(() => lastQueue!.stop(lastQueue!.getSnapshot().items[0]!.key));
    answerCheck();
    expect(await within(dialog).findByText("Choose a photo first.")).toBeTruthy();
    const batches = Object.values(lastQueue!.getSnapshot().batches);
    expect(batches.every((batch) => !batch.answered)).toBe(true);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it("blocks Upload only for answers photos actually use", async () => {
    const api = makeApi();
    const dialog = open(api, { access: SPOT, multiple: true });
    choose(dialog, ["pier-1.jpg", "pier-2.jpg"]);
    // Both photos get their own answers (no people); the shared ones then say "under 21".
    for (const index of [0, 1]) {
      fireEvent.click(
        within(within(dialog).getAllByTestId("upload-photo")[index]!).getByRole("button", {
          name: "Different answers",
        }),
      );
      answerAll(dialog);
      fireEvent.change(
        within(dialog).getByLabelText("Describe the photo for people who can't see it"),
        { target: { value: `Synthetic pier ${index + 1}` } },
      );
      fireEvent.click(
        within(within(dialog).getAllByTestId("upload-photo")[index]!).getByRole("button", {
          name: "Own answers",
        }),
      );
    }
    answer(dialog, "Are there people in the photo?", "Yes");
    answer(dialog, "Could anyone in it be under 21?", "Yes");
    await waitFor(() =>
      expect(within(dialog).getByTestId("upload-answers").getAttribute("data-spot-check")).toBe(
        "done",
      ),
    );
    // No photo uses the shared answers, so they don't block.
    expect(within(dialog).queryByTestId("upload-slot-conflict")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Upload 2 photos" })).toBeTruthy();
  });
});
