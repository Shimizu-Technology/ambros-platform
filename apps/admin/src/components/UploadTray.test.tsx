// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminApiClient } from "../lib/api";
import { UploadQueue, type UploadItem, type UploadQueueSnapshot } from "../lib/uploadQueue";
import type { LibraryPhoto } from "../types/admin";
import { LEAVE_WHILE_UPLOADING, UploadQueueProvider, useUploadQueue } from "./UploadQueueProvider";
import { traySummary, UploadTray, uploadStatusText } from "./UploadTray";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function item(overrides: Partial<UploadItem> = {}): UploadItem {
  return {
    key: "upload-1",
    batchId: "batch-1",
    name: "dock.jpg",
    size: 1000,
    previewUrl: null,
    status: "waiting",
    progress: 0,
    message: null,
    retryable: true,
    answered: true,
    keepInPhotos: false,
    photo: null,
    claimed: false,
    ...overrides,
  };
}

/** A queue whose snapshot the test sets, and whose actions are spies. */
function fakeQueue() {
  const queue = new UploadQueue({} as AdminApiClient);
  vi.spyOn(queue, "stop").mockImplementation(() => {});
  vi.spyOn(queue, "retry").mockImplementation(() => {});
  vi.spyOn(queue, "keepInPhotos").mockImplementation(() => {});
  vi.spyOn(queue, "remove").mockImplementation(() => {});
  vi.spyOn(queue, "clearFinished").mockImplementation(() => {});
  vi.spyOn(queue, "dismissNotice").mockImplementation(() => {});
  vi.spyOn(queue, "tryAgain").mockImplementation(() => {});
  return queue;
}

function snapshot(
  items: UploadItem[],
  notices: UploadQueueSnapshot["notices"] = [],
  held: UploadQueueSnapshot["held"] = null,
) {
  return { items, batches: {}, notices, held };
}

function renderTray(
  snap: UploadQueueSnapshot,
  props: Partial<Parameters<typeof UploadTray>[0]> = {},
) {
  const queue = fakeQueue();
  const onOpenPhoto = vi.fn();
  const onAnswer = vi.fn();
  const view = render(
    <UploadTray
      queue={queue}
      snapshot={snap}
      onOpenPhoto={onOpenPhoto}
      onAnswer={onAnswer}
      canAnswer={() => true}
      {...props}
    />,
  );
  return { queue, onOpenPhoto, onAnswer, view };
}

const PHOTO = { id: 42, alt_text: "Synthetic crates", thumb_url: null } as unknown as LibraryPhoto;

describe("UploadTray (slice M-Q1)", () => {
  it("names each state in plain words", () => {
    expect(uploadStatusText(item({ status: "waiting" }))).toBe("Waiting");
    expect(uploadStatusText(item({ status: "shrinking" }))).toBe("Shrinking");
    expect(uploadStatusText(item({ status: "sending" }))).toBe("Sending");
    expect(uploadStatusText(item({ status: "sent", answered: false }))).toBe(
      "Sent, waiting for your answers",
    );
    expect(uploadStatusText(item({ status: "processing" }))).toBe("Getting ready");
    expect(uploadStatusText(item({ status: "ready" }))).toBe("Ready");
    expect(uploadStatusText(item({ status: "ready", claimed: true }))).toBe(
      "Ready, added to the form",
    );
    expect(uploadStatusText(item({ status: "conflict" }))).toBe("Can't go here");
    expect(uploadStatusText(item({ status: "failed" }))).toBe("Didn't upload");
    expect(uploadStatusText(item({ status: "failed", retryable: false }))).toBe("Couldn't be used");
    expect(uploadStatusText(item({ status: "stopped" }))).toBe("Stopped");
  });

  it("sums the batch up in one line that never changes with the percent", () => {
    const items = [
      item({ key: "a", status: "sending", progress: 0.4 }),
      item({ key: "b", status: "ready" }),
      item({ key: "c", status: "failed" }),
      item({ key: "d", status: "sent", answered: false }),
    ];
    expect(traySummary(items)).toBe(
      "Uploading 2 of 4 done · 1 needs your answers · 1 needs a look",
    );
    items[0] = item({ key: "a", status: "sending", progress: 0.9 });
    expect(traySummary(items)).toBe(
      "Uploading 2 of 4 done · 1 needs your answers · 1 needs a look",
    );
    expect(traySummary([item({ status: "ready" }), item({ key: "b", status: "ready" })])).toBe(
      "2 photos ready",
    );
    // A photo it couldn't check on needs a look too.
    expect(traySummary([item({ status: "unknown" }), item({ key: "b", status: "ready" })])).toBe(
      "1 photo ready · 1 needs a look",
    );
    // Everything still going is only waiting for answers: say that, not "Uploading 0 of 3".
    expect(
      traySummary([
        item({ key: "a", status: "sent", answered: false }),
        item({ key: "b", status: "sent", answered: false }),
        item({ key: "c", status: "sent", answered: false }),
      ]),
    ).toBe("3 photos waiting for your answers");
    expect(
      traySummary([
        item({ key: "a", status: "sent", answered: false }),
        item({ key: "b", status: "ready" }),
      ]),
    ).toBe("1 photo waiting for your answers · 1 done");
  });

  it("is a labelled region with a polite summary, and shows the percent beside a progress bar", () => {
    renderTray(snapshot([item({ status: "sending", progress: 0.42 })]));
    const tray = screen.getByRole("region", { name: "Photo uploads" });
    expect(within(tray).getByTestId("upload-tray-summary").getAttribute("aria-live")).toBe(
      "polite",
    );
    expect(within(tray).getByTestId("upload-tray-summary").textContent).not.toContain("42");
    expect(within(tray).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
    expect(within(tray).getByTestId("upload-row-status").textContent).toContain("42%");
    // Focus never moves to the tray on its own.
    expect(tray.contains(document.activeElement)).toBe(false);
  });

  it("offers Stop while a photo is on its way, Retry after a failure, Open once it's ready", () => {
    const { queue, onOpenPhoto } = renderTray(
      snapshot([
        item({ key: "a", status: "sending" }),
        item({ key: "b", status: "failed", message: "The photo didn't finish uploading." }),
        item({ key: "c", status: "ready", photo: PHOTO }),
        item({ key: "d", status: "failed", retryable: false, message: "Not a photo." }),
        item({
          key: "e",
          status: "conflict",
          message: "Rewards photos can't show anyone under 21.",
        }),
      ]),
    );
    const rows = screen.getAllByTestId("upload-row");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Stop" }));
    expect(queue.stop).toHaveBeenCalledWith("a");
    expect(rows[1]!.textContent).toContain("The photo didn't finish uploading.");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Retry" }));
    expect(queue.retry).toHaveBeenCalledWith("b");
    expect(rows[2]!.textContent).toContain("Synthetic crates");
    fireEvent.click(within(rows[2]!).getByRole("button", { name: "Open" }));
    expect(onOpenPhoto).toHaveBeenCalledWith(42);
    expect(within(rows[3]!).queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(within(rows[4]!).getByRole("button", { name: "Save to Photos only" }));
    expect(queue.keepInPhotos).toHaveBeenCalledWith("e");
  });

  it("asks once per batch for answers still missing", () => {
    const { onAnswer } = renderTray(
      snapshot([
        item({ key: "a", status: "sent", answered: false }),
        item({ key: "b", status: "sending", answered: false }),
      ]),
    );
    const asks = screen.getAllByRole("button", { name: "Answer questions" });
    expect(asks).toHaveLength(1);
    fireEvent.click(asks[0]!);
    expect(onAnswer).toHaveBeenCalledWith("batch-1");
  });

  it("folds down to its summary, and closes once nothing is still going", () => {
    const { queue } = renderTray(snapshot([item({ status: "ready", photo: PHOTO })]));
    const toggle = screen.getByRole("button", { name: "Hide uploads" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByTestId("upload-row")).toBeNull();
    expect(screen.getByTestId("upload-tray-summary").textContent).toBe("1 photo ready");
    expect(screen.getByRole("button", { name: "Show uploads" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close uploads" }));
    expect(queue.clearFinished).toHaveBeenCalled();
  });

  it("can't be closed while a photo is still going", () => {
    renderTray(snapshot([item({ status: "processing" })]));
    expect(screen.queryByRole("button", { name: "Close uploads" })).toBeNull();
  });

  it("opens a finished batch in Photos from its note", () => {
    const { queue, onOpenPhoto } = renderTray(
      snapshot(
        [item({ status: "ready", photo: PHOTO })],
        [{ id: "n1", batchId: "batch-1", text: "Your photo is ready.", photoId: 42 }],
      ),
    );
    const note = screen.getByTestId("upload-tray-notice");
    expect(note.textContent).toContain("Your photo is ready.");
    fireEvent.click(within(note).getByRole("button", { name: "Open in Photos" }));
    // The note goes only once Photos actually opens (staff may stay on unsaved changes).
    expect(queue.dismissNotice).not.toHaveBeenCalled();
    expect(onOpenPhoto).toHaveBeenCalledWith(42, expect.any(Function));
    onOpenPhoto.mock.calls[0]![1]();
    expect(queue.dismissNotice).toHaveBeenCalledWith("n1");
  });

  it("shows one banner while the queue waits, with Try again, and no percent", () => {
    const { queue } = renderTray(
      snapshot([item({ status: "sending", progress: 0.42 })], [], "sign_in"),
    );
    const banner = screen.getByTestId("upload-tray-held");
    expect(banner.textContent).toContain("Sign in again to keep uploading");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByTestId("upload-row-status").textContent).not.toContain("42");
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    expect(queue.tryAgain).toHaveBeenCalled();
    cleanup();
    renderTray(snapshot([item({ status: "sent" })], [], "service_busy"));
    expect(screen.getByTestId("upload-tray-held").textContent).toContain(
      "The sign-in service is busy; we'll try again",
    );
  });

  it("isn't there at all when nothing is uploading", () => {
    renderTray(snapshot([]));
    expect(screen.queryByTestId("upload-tray")).toBeNull();
  });
});

describe("UploadQueueProvider: leaving the page (slice M-Q1)", () => {
  it("asks before the page closes only while photos are still on their way", async () => {
    let stored: () => void = () => {};
    const api = {
      startMediaUpload: vi.fn(async () => ({
        media_upload: {
          id: "up-1",
          purpose: "create",
          status: "pending",
          refusal_reason: null,
          media_asset_id: null,
        },
        upload: { url: "https://storage.example.test/", fields: {} },
      })),
      sendFileToStorage: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            stored = resolve;
          }),
      ),
      checkMediaUpload: vi.fn(),
    } as unknown as AdminApiClient;
    let context: ReturnType<typeof useUploadQueue> = null;
    function Grab() {
      context = useUploadQueue();
      return null;
    }
    render(
      <UploadQueueProvider
        api={api}
        onOpenPhoto={vi.fn()}
        prepare={async (file, contentType) => ({ file, contentType, shrunk: false })}
      >
        <Grab />
      </UploadQueueProvider>,
    );
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      return event;
    };
    expect(leave().defaultPrevented).toBe(false);

    act(() => {
      const access = {
        view_library: true,
        manage_library: true,
        clear_rights: true,
        can_upload: true,
        upload_slots: [],
        places: [],
      };
      const batch = context!.openUploader({ access, multiple: true });
      context!.queue.addFiles(batch, [new File(["x"], "dock.jpg", { type: "image/jpeg" })]);
    });
    await vi.waitFor(() => expect(api.sendFileToStorage).toHaveBeenCalled());
    const event = leave();
    expect(event.defaultPrevented).toBe(true);
    expect(LEAVE_WHILE_UPLOADING).toBe(
      "Photos are still uploading. If you leave now, they won't be saved.",
    );
    // Stopped: nothing left to lose.
    act(() => {
      const key = context!.queue.getSnapshot().items[0]!.key;
      context!.queue.stop(key);
    });
    stored();
    expect(leave().defaultPrevented).toBe(false);
  });
});

describe("UploadQueueProvider: another person signs in mid-upload (slice M-Q1 review)", () => {
  function signedInApi() {
    let releaseStorage: () => void = () => {};
    const signals: (AbortSignal | undefined)[] = [];
    const api = {
      startMediaUpload: vi.fn(async () => ({
        media_upload: {
          id: "up-1",
          purpose: "create",
          status: "pending",
          refusal_reason: null,
          media_asset_id: null,
        },
        upload: { url: "https://storage.example.test/", fields: {} },
      })),
      sendFileToStorage: vi.fn(
        (_target: unknown, _file: File, _progress: unknown, signal?: AbortSignal) =>
          new Promise<void>((resolve) => {
            releaseStorage = resolve;
            signals.push(signal);
          }),
      ),
      finalizeMediaUpload: vi.fn(),
      getMediaUploads: vi.fn(),
      checkMediaUpload: vi.fn(async () => ({ slot: "", conflicts: [] })),
    };
    return {
      api: api as unknown as AdminApiClient & typeof api,
      release: () => releaseStorage(),
      signals,
    };
  }

  it("ends the first person's uploads: nothing of theirs is sent with the second person's sign-in", async () => {
    const first = signedInApi();
    const second = signedInApi();
    let context: ReturnType<typeof useUploadQueue> = null;
    function Grab() {
      context = useUploadQueue();
      return null;
    }
    // As the shell does: the tray is keyed by the signed-in staff member.
    function Shell({ staffId, api }: { staffId: number; api: AdminApiClient }) {
      return (
        <UploadQueueProvider
          key={staffId}
          api={api}
          onOpenPhoto={vi.fn()}
          pollMs={1}
          maxPollMs={1}
          prepare={async (file, contentType) => ({ file, contentType, shrunk: false })}
        >
          <Grab />
        </UploadQueueProvider>
      );
    }
    const view = render(<Shell staffId={1} api={first.api} />);
    act(() => {
      const access = {
        view_library: true,
        manage_library: true,
        clear_rights: true,
        can_upload: true,
        upload_slots: [],
        places: [],
      };
      const batch = context!.openUploader({ access, multiple: true });
      const { added } = context!.queue.addFiles(batch, [
        new File(["x"], "first-person.jpg", { type: "image/jpeg" }),
      ]);
      context!.queue.answer(batch, {
        [added[0]!]: { attributes: { alt_text: "Synthetic" }, keepInPhotos: false },
      });
    });
    await vi.waitFor(() => expect(first.api.sendFileToStorage).toHaveBeenCalled());
    expect(screen.getByTestId("upload-tray")).toBeTruthy();

    // Signed out, and someone else signed in.
    view.rerender(<Shell staffId={2} api={second.api} />);
    // The first person's send was stopped, not just forgotten.
    expect(first.signals[0]?.aborted).toBe(true);
    expect(screen.queryByTestId("upload-tray")).toBeNull();
    expect(context!.queue.getSnapshot().items).toEqual([]);
    first.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.api.finalizeMediaUpload).not.toHaveBeenCalled();
    for (const fn of Object.values(second.api)) expect(fn).not.toHaveBeenCalled();
  });
});
