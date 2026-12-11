import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, UPLOAD_ABORTED_CODE, type AdminApiClient } from "./api";
import { canStop, isUnsent, UploadQueue, type UploadAnswers } from "./uploadQueue";
import type { LibraryPhoto, MediaUploadPollResponse } from "../types/admin";

/** Every queue a test made, ended after it so no poll timer leaks into the next test. */
const made: UploadQueue[] = [];

afterEach(() => {
  made.splice(0).forEach((queue) => queue.dispose());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function photo(id: number): LibraryPhoto {
  return { id, alt_text: `Synthetic photo ${id}`, thumb_url: null } as unknown as LibraryPhoto;
}

const ANSWERS: UploadAnswers = {
  attributes: { alt_text: "Synthetic crates", usage_scope: "open_corporate" },
  keepInPhotos: false,
};

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A synthetic API: each start gets the next upload id, storage sends are held until the test lets
 * them go (or answer at once), and the status of each upload is whatever `statuses` says.
 */
function makeApi({ holdStorage = false } = {}) {
  let next = 0;
  const statuses = new Map<string, MediaUploadPollResponse["media_upload"]["status"]>();
  const held: { resolve: () => void; signal?: AbortSignal; progress: (n: number) => void }[] = [];
  const api = {
    startMediaUpload: vi.fn(async () => {
      next += 1;
      const id = `up-${next}`;
      statuses.set(id, "pending");
      return {
        media_upload: {
          id,
          purpose: "create" as const,
          status: "pending" as const,
          refusal_reason: null,
          media_asset_id: null,
          expires_at: new Date(Date.now() + 6 * 3_600_000).toISOString(),
        },
        upload: { url: "https://storage.example.test/", fields: { key: `incoming/${id}` } },
      };
    }),
    sendFileToStorage: vi.fn(
      (_target: unknown, _file: File, onProgress: (n: number) => void, signal?: AbortSignal) => {
        if (!holdStorage) {
          onProgress(1);
          return Promise.resolve();
        }
        return new Promise<void>((resolve, reject) => {
          held.push({ resolve, signal, progress: onProgress });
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
        });
      },
    ),
    finalizeMediaUpload: vi.fn(async (id: string) => {
      statuses.set(id, "processing");
      return {
        media_upload: {
          id,
          purpose: "create" as const,
          status: "processing" as const,
          refusal_reason: null,
          media_asset_id: Number(id.slice(3)) + 100,
        },
        media_asset: photo(Number(id.slice(3)) + 100),
      };
    }),
    getMediaUploads: vi.fn(async (ids: string[]) => ({
      media_uploads: ids.map((id) => ({
        media_upload: {
          id,
          purpose: "create" as const,
          status: statuses.get(id) ?? "processing",
          refusal_reason:
            statuses.get(id) === "refused" ? "This file isn't a photo we can use." : null,
          media_asset_id: Number(id.slice(3)) + 100,
        },
        media_asset: photo(Number(id.slice(3)) + 100),
      })),
    })),
  };
  return { api: api as unknown as AdminApiClient & typeof api, statuses, held };
}

const sendAsChosen = async (file: File, contentType: string) => ({
  file,
  contentType,
  shrunk: false,
});

function file(name = "dock.jpg") {
  return new File(["synthetic"], name, { type: "image/jpeg" });
}

function makeQueue(api: AdminApiClient, options = {}) {
  const queue = new UploadQueue(api, {
    pollMs: 1,
    maxPollMs: 1,
    prepare: sendAsChosen,
    ...options,
  });
  made.push(queue);
  return queue;
}

function itemsOf(queue: UploadQueue) {
  return queue.getSnapshot().items;
}

describe("UploadQueue (slice M-Q1)", () => {
  it("sends each photo as soon as it's chosen and finishes it once its answers are in", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    expect(queue.hasUnsent()).toBe(true);

    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith("up-1", ANSWERS.attributes, {
      keepInPhotos: false,
    });
    expect(queue.hasUnsent()).toBe(false);
    statuses.set("up-1", "ready");
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
    expect(itemsOf(queue)[0]!.photo?.id).toBe(101);
  });

  it("sends at most three photos at once and shrinks one at a time", async () => {
    const { api, held } = makeApi({ holdStorage: true });
    let shrinking = 0;
    let most = 0;
    const prepare = vi.fn(async (f: File, contentType: string) => {
      shrinking += 1;
      most = Math.max(most, shrinking);
      await tick(1);
      shrinking -= 1;
      return { file: f, contentType, shrunk: false };
    });
    const queue = makeQueue(api, { prepare });
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    queue.addFiles(batch, [
      file("1.jpg"),
      file("2.jpg"),
      file("3.jpg"),
      file("4.jpg"),
      file("5.jpg"),
    ]);
    await vi.waitFor(() => expect(held).toHaveLength(3));
    await tick(20);
    expect(held).toHaveLength(3);
    expect(most).toBe(1);
    expect(itemsOf(queue).filter((item) => item.status === "sending")).toHaveLength(3);
    // Letting one go at a time, never more than three are out at once, and all five go.
    let mostOut = 0;
    for (let released = 0; released < 5; released += 1) {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(released));
      const out = held.length - released;
      mostOut = Math.max(mostOut, out);
      expect(out).toBeLessThanOrEqual(3);
      held[released]!.resolve();
    }
    expect(mostOut).toBe(3);
    await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
  });

  it("asks about every photo being made ready in one status request a tick", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file("1.jpg"), file("2.jpg"), file("3.jpg")]);
    queue.answer(batch, Object.fromEntries(added.map((key) => [key, ANSWERS])));
    await vi.waitFor(() =>
      expect(itemsOf(queue).every((item) => item.status === "processing")).toBe(true),
    );
    await vi.waitFor(() =>
      expect(api.getMediaUploads).toHaveBeenCalledWith(["up-1", "up-2", "up-3"]),
    );
    ["up-1", "up-2", "up-3"].forEach((id) => statuses.set(id, "ready"));
    await vi.waitFor(() =>
      expect(itemsOf(queue).every((item) => item.status === "ready")).toBe(true),
    );
    // Exactly one request a round, about all three: never one per photo.
    expect(api.getMediaUploads.mock.calls.length).toBeGreaterThan(0);
    for (const call of api.getMediaUploads.mock.calls) {
      expect([...call[0]].sort()).toEqual(["up-1", "up-2", "up-3"]);
    }
  });

  it("stops a photo mid-send, and Retry sends it again", async () => {
    const { api, held } = makeApi({ holdStorage: true });
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    expect(canStop(itemsOf(queue)[0]!.status)).toBe(true);
    queue.stop(added[0]!);
    expect(held[0]!.signal?.aborted).toBe(true);
    await tick();
    expect(itemsOf(queue)[0]).toMatchObject({
      status: "stopped",
      message: "Stopped. Nothing was saved.",
    });
    expect(isUnsent("stopped")).toBe(false);
    queue.retry(added[0]!);
    await vi.waitFor(() => expect(held).toHaveLength(2));
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
  });

  it("reports a send that failed in plain words, and Retry tries again", async () => {
    const { api } = makeApi();
    api.sendFileToStorage.mockRejectedValueOnce(
      new AdminApiError({
        status: 0,
        error: "upload_failed",
        code: "storage_upload_failed",
        message: "The photo didn't finish uploading. Check your connection and try again.",
      }),
    );
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
    expect(itemsOf(queue)[0]).toMatchObject({
      retryable: true,
      message: "The photo didn't finish uploading. Check your connection and try again.",
    });
    queue.retry(added[0]!);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
  });

  it("sends the photo again when the API no longer has the stored file", async () => {
    const { api } = makeApi();
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "upload_missing",
        message: "We didn't receive the file. Try uploading it again.",
      }),
    );
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.finalizeMediaUpload).toHaveBeenLastCalledWith("up-2", expect.anything(), {
      keepInPhotos: false,
    });
  });

  it("sends the photo again once the stored file's time is up before the answers come", async () => {
    const { api } = makeApi();
    let now = Date.now();
    const queue = makeQueue(api, { now: () => now });
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
    now += 7 * 3_600_000;
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    expect(api.startMediaUpload).toHaveBeenCalledTimes(2);
    expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1);
    expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
      "up-2",
      expect.anything(),
      expect.anything(),
    );
  });

  it("waits for the spot to be chosen, and sends again for a new spot", async () => {
    const { api } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: null });
    const { added } = queue.addFiles(batch, [file()]);
    await tick(10);
    expect(api.startMediaUpload).not.toHaveBeenCalled();
    queue.setBatchTarget(batch, { purpose: "create", slot: "island_hero", branchId: 1 });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
    queue.setBatchTarget(batch, { purpose: "create", slot: "island_hero", branchId: 2 });
    await vi.waitFor(() => expect(api.startMediaUpload).toHaveBeenCalledTimes(2));
    expect(api.startMediaUpload).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "island_hero", branchId: 2 }),
      expect.any(AbortSignal),
    );
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() =>
      expect(api.finalizeMediaUpload).toHaveBeenCalledWith(
        "up-2",
        expect.anything(),
        expect.anything(),
      ),
    );
  });

  it("shows why a photo can't go in its spot, and can still save it to Photos only", async () => {
    const { api } = makeApi();
    api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "slot_conflict",
        message: "This photo can't be used here.",
        details: { minors: ["Photos for Rewards items can't show anyone who might be under 21."] },
      }),
    );
    const queue = makeQueue(api);
    const batch = queue.createBatch({
      label: "Photos",
      target: { purpose: "create", slot: "reward_item" },
    });
    const { added } = queue.addFiles(batch, [file()]);
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("conflict"));
    expect(itemsOf(queue)[0]!.message).toBe(
      "Photos for Rewards items can't show anyone who might be under 21.",
    );
    queue.keepInPhotos(added[0]!);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    expect(api.finalizeMediaUpload).toHaveBeenLastCalledWith("up-1", ANSWERS.attributes, {
      keepInPhotos: true,
    });
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("reports a refused file without Retry, a lost sign-in by holding, and lost access for good", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file("not-a-photo.jpg"), file("b.jpg")]);
    queue.answer(batch, Object.fromEntries(added.map((key) => [key, ANSWERS])));
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    statuses.set("up-1", "refused");
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
    expect(itemsOf(queue)[0]).toMatchObject({
      retryable: false,
      message: "This file isn't a photo we can use.",
    });

    // A sign-in that ran out: the server still has the photo, so it's held, not lost.
    api.getMediaUploads.mockRejectedValue(
      new AdminApiError({
        status: 401,
        error: "unauthorized",
        code: "invalid_staff_token",
        message: "",
      }),
    );
    await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
    expect(itemsOf(queue)[1]!.status).toBe("processing");

    // Access taken away (403): asking again can't help.
    queue.tryAgain();
    api.getMediaUploads.mockRejectedValue(
      new AdminApiError({
        status: 403,
        error: "forbidden",
        code: "insufficient_permission",
        message: "",
      }),
    );
    await vi.waitFor(() => expect(itemsOf(queue)[1]!.status).toBe("failed"));
    expect(itemsOf(queue)[1]!.retryable).toBe(false);
    const calls = api.getMediaUploads.mock.calls.length;
    await tick(20);
    expect(api.getMediaUploads.mock.calls.length).toBe(calls);
  });

  it("keeps asking through connection trouble while the server is getting a photo ready", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    queue.answer(batch, { [added[0]!]: ANSWERS });
    api.getMediaUploads.mockRejectedValueOnce(new Error("offline"));
    api.getMediaUploads.mockRejectedValueOnce(new Error("offline"));
    await vi.waitFor(() => expect(api.getMediaUploads.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(itemsOf(queue)[0]!.status).toBe("processing");
    statuses.set("up-1", "ready");
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
  });

  it("lets the form that started a batch take its photo, and offers the rest in Photos", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const mine = queue.createBatch({ label: "Rewards item photo", target: { purpose: "create" } });
    const other = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const watcher = vi.fn(() => true);
    queue.watch(mine, watcher);
    const a = queue.addFiles(mine, [file("a.jpg")]).added[0]!;
    const b = queue.addFiles(other, [file("b.jpg")]).added[0]!;
    queue.answer(mine, { [a]: ANSWERS });
    queue.answer(other, { [b]: ANSWERS });
    await vi.waitFor(() =>
      expect(itemsOf(queue).every((i) => i.status === "processing")).toBe(true),
    );
    statuses.set("up-1", "ready");
    statuses.set("up-2", "ready");
    await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "ready")).toBe(true));
    expect(watcher).toHaveBeenCalledWith(expect.objectContaining({ key: a }), photo(101));
    expect(itemsOf(queue).find((i) => i.key === a)!.claimed).toBe(true);
    const notices = queue.getSnapshot().notices;
    expect(notices).toEqual([
      expect.objectContaining({ batchId: other, text: "Your photo is ready.", photoId: 102 }),
    ]);
    queue.dismissNotice(notices[0]!.id);
    expect(queue.getSnapshot().notices).toEqual([]);
  });

  it("says how many of a batch are ready and how many couldn't be used", async () => {
    const { api, statuses } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file("1.jpg"), file("2.jpg"), file("3.jpg")]);
    queue.answer(batch, Object.fromEntries(added.map((key) => [key, ANSWERS])));
    await vi.waitFor(() =>
      expect(itemsOf(queue).every((i) => i.status === "processing")).toBe(true),
    );
    statuses.set("up-1", "ready");
    statuses.set("up-2", "ready");
    statuses.set("up-3", "refused");
    await vi.waitFor(() => expect(queue.getSnapshot().notices).toHaveLength(1));
    expect(queue.getSnapshot().notices[0]).toMatchObject({
      text: "2 photos are ready. 1 couldn't be used.",
      photoId: null,
    });
    queue.clearFinished();
    expect(itemsOf(queue)).toEqual([]);
    expect(queue.getSnapshot().batches).toEqual({});
  });

  it("refuses files it can't send, in plain words, and keeps the rest", () => {
    const { api } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const result = queue.addFiles(batch, [
      file("ok.jpg"),
      new File(["x"], "notes.pdf", { type: "application/pdf" }),
    ]);
    expect(result.added).toHaveLength(1);
    expect(result.errors).toEqual(["notes.pdf: Upload a JPG, PNG, WebP or HEIC photo."]);
  });

  it("forgets a batch closed before any photo was chosen", () => {
    const { api } = makeApi();
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    queue.dropBatchIfEmpty(batch);
    expect(queue.getSnapshot().batches).toEqual({});
  });

  it("ends everything on dispose: requests stop, nothing finishes, and the tray is empty", async () => {
    const { api, held } = makeApi({ holdStorage: true });
    const revoke = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(Object.create(URL), {
        createObjectURL: vi.fn(() => "blob:synthetic"),
        revokeObjectURL: revoke,
      }),
    );
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file("a.jpg")]);
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(held).toHaveLength(1));
    const watcher = vi.fn(() => true);
    queue.watch(batch, watcher);

    queue.dispose();
    expect(held[0]!.signal?.aborted).toBe(true);
    expect(revoke).toHaveBeenCalledWith("blob:synthetic");
    expect(queue.getSnapshot()).toEqual({ items: [], batches: {}, notices: [], held: null });
    held[0]!.resolve();
    await tick(10);
    expect(api.finalizeMediaUpload).not.toHaveBeenCalled();
    expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(watcher).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("keeps each photo on the sign-in it started with, and never sends again after a 401 or 403", async () => {
    const first = makeApi();
    const second = makeApi();
    first.api.finalizeMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 403,
        error: "forbidden",
        code: "media_upload_not_found",
        message: "That upload doesn't exist.",
      }),
    );
    const queue = makeQueue(first.api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
    queue.setApi(second.api);
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
    expect(itemsOf(queue)[0]!.retryable).toBe(false);
    expect(first.api.startMediaUpload).toHaveBeenCalledTimes(1);
    for (const fn of Object.values(second.api)) expect(fn).not.toHaveBeenCalled();
  });

  it("frees the browser's preview once the server's thumbnail is there", async () => {
    const { api, statuses } = makeApi();
    const revoke = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(Object.create(URL), {
        createObjectURL: vi.fn(() => "blob:preview"),
        revokeObjectURL: revoke,
      }),
    );
    api.getMediaUploads.mockImplementation(async (ids: string[]) => ({
      media_uploads: ids.map((id) => ({
        media_upload: {
          id,
          purpose: "create" as const,
          status: statuses.get(id) ?? "processing",
          refusal_reason: null,
          media_asset_id: 101,
        },
        media_asset: { ...photo(101), thumb_url: "https://media.example.test/101-thumb.webp" },
      })),
    }));
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const { added } = queue.addFiles(batch, [file()]);
    expect(itemsOf(queue)[0]!.previewUrl).toBe("blob:preview");
    queue.answer(batch, { [added[0]!]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    expect(revoke).not.toHaveBeenCalled();
    statuses.set("up-1", "ready");
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
    expect(revoke).toHaveBeenCalledWith("blob:preview");
    expect(itemsOf(queue)[0]!.previewUrl).toBeNull();
    vi.unstubAllGlobals();
  });

  it("asks about each photo with the client of the sign-in it started with", async () => {
    const first = makeApi();
    const second = makeApi();
    const queue = makeQueue(first.api);
    const one = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const a = queue.addFiles(one, [file("a.jpg")]).added[0]!;
    queue.answer(one, { [a]: ANSWERS });
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    queue.setApi(second.api);
    const two = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    const b = queue.addFiles(two, [file("b.jpg")]).added[0]!;
    queue.answer(two, { [b]: ANSWERS });
    await vi.waitFor(() =>
      expect(itemsOf(queue).every((i) => i.status === "processing")).toBe(true),
    );
    await vi.waitFor(() => expect(second.api.getMediaUploads).toHaveBeenCalled());
    await vi.waitFor(() => expect(first.api.getMediaUploads).toHaveBeenCalled());
    for (const call of first.api.getMediaUploads.mock.calls) expect(call[0]).toEqual(["up-1"]);
    for (const call of second.api.getMediaUploads.mock.calls) expect(call[0]).toEqual(["up-1"]);
    expect(first.api.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(second.api.startMediaUpload).toHaveBeenCalledTimes(1);
    first.statuses.set("up-1", "ready");
    second.statuses.set("up-1", "ready");
    await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "ready")).toBe(true));
  });

  it("offers no Retry when the API refuses the photo itself at the start", async () => {
    const { api } = makeApi();
    api.startMediaUpload.mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "invalid_upload",
        message: "Photos can be up to 25 MB.",
      }),
    );
    const queue = makeQueue(api);
    const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
    queue.addFiles(batch, [file()]);
    await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
    expect(itemsOf(queue)[0]).toMatchObject({
      retryable: false,
      message: "Photos can be up to 25 MB.",
    });
  });

  describe("holding the whole queue (an expired sign-in, or sign-ins that can't be checked)", () => {
    const expired = () =>
      new AdminApiError({
        status: 401,
        error: "unauthorized",
        code: "invalid_staff_token",
        message: "Staff session token has expired",
      });
    const busy = () =>
      new AdminApiError({
        status: 503,
        error: "unavailable",
        code: "staff_auth_unavailable",
        message: "We can't check sign-ins right now. Try again in a minute.",
      });

    it("sends one request, not thirty, on an expired sign-in, and carries on once it works", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api } = makeApi();
        const working = api.startMediaUpload.getMockImplementation()!;
        api.startMediaUpload.mockImplementation(async () => {
          throw expired();
        });
        const queue = makeQueue(api);
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        queue.addFiles(
          batch,
          Array.from({ length: 30 }, (_, n) => file(`photo-${n}.jpg`)),
        );
        await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
        await vi.advanceTimersByTimeAsync(5_000);
        expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
        expect(itemsOf(queue).every((i) => i.status === "waiting")).toBe(true);

        // Signed in again: the timer's try works, and the rest carry on.
        api.startMediaUpload.mockImplementation(working);
        await vi.advanceTimersByTimeAsync(15_000);
        await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
        expect(queue.getSnapshot().held).toBeNull();
        expect(api.startMediaUpload).toHaveBeenCalledTimes(31);
      } finally {
        vi.useRealTimers();
      }
    });

    it("holds mid-batch on a 401, then finishes every photo left, answered sent ones too", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const { added } = queue.addFiles(batch, [
        file("1.jpg"),
        file("2.jpg"),
        file("3.jpg"),
        file("4.jpg"),
      ]);
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      // The first answer goes in and is refused for an expired sign-in: the queue holds.
      api.finalizeMediaUpload.mockRejectedValueOnce(expired());
      queue.answer(batch, Object.fromEntries(added.map((key) => [key, ANSWERS])));
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      expect(itemsOf(queue).filter((i) => i.status === "sent").length).toBeGreaterThan(0);
      queue.tryAgain();
      await vi.waitFor(() =>
        expect(itemsOf(queue).every((i) => i.status === "processing")).toBe(true),
      );
      ["up-1", "up-2", "up-3", "up-4"].forEach((id) => statuses.set(id, "ready"));
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "ready")).toBe(true));
      expect(api.startMediaUpload).toHaveBeenCalledTimes(4);
    });

    it("finalizes more than three stored photos, three at a time", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const names = Array.from({ length: 7 }, (_, n) => file(`p${n}.jpg`));
      const { added } = queue.addFiles(batch, names);
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      // Every answer waits until the test lets it go.
      const realFinalize = api.finalizeMediaUpload.getMockImplementation()!;
      const waiting: (() => void)[] = [];
      api.finalizeMediaUpload.mockImplementation(
        (id: string) => new Promise((resolve) => waiting.push(() => resolve(realFinalize(id)))),
      );
      queue.answer(batch, Object.fromEntries(added.map((key) => [key, ANSWERS])));
      await vi.waitFor(() => expect(waiting).toHaveLength(3));
      await tick(20);
      expect(waiting).toHaveLength(3);
      waiting[0]!();
      await vi.waitFor(() => expect(waiting).toHaveLength(4));
      for (let i = 1; i < 7; i += 1) {
        await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(i));
        const out = itemsOf(queue).filter((item) => item.status === "finishing").length;
        expect(out).toBeLessThanOrEqual(3);
        waiting[i]!();
      }
      await vi.waitFor(() =>
        expect(itemsOf(queue).every((i) => i.status === "processing")).toBe(true),
      );
      expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(7);
    });

    it("stops asking about photos while held, and asks again after", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api, statuses } = makeApi();
        const queue = makeQueue(api);
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        const { added } = queue.addFiles(batch, [file()]);
        queue.answer(batch, { [added[0]!]: ANSWERS });
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
        api.getMediaUploads.mockRejectedValueOnce(expired());
        await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
        const calls = api.getMediaUploads.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(api.getMediaUploads.mock.calls.length).toBe(calls);
        statuses.set("up-1", "ready");
        await vi.advanceTimersByTimeAsync(6_000);
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
        expect(queue.getSnapshot().held).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("holds on a sign-in service outage (503) and recovers", async () => {
      const { api } = makeApi();
      api.startMediaUpload.mockRejectedValueOnce(busy());
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      queue.addFiles(batch, [file("1.jpg"), file("2.jpg")]);
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("service_busy"));
      expect(itemsOf(queue).every((i) => i.status === "waiting")).toBe(true);
      queue.tryAgain();
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      expect(queue.getSnapshot().held).toBeNull();
    });

    it("lets Stop and Retry work while held; photos added meanwhile wait", async () => {
      const { api } = makeApi();
      api.startMediaUpload.mockRejectedValueOnce(expired());
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const { added } = queue.addFiles(batch, [file("1.jpg"), file("2.jpg")]);
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      queue.stop(added[1]!);
      expect(itemsOf(queue)[1]!.status).toBe("stopped");
      const late = queue.addFiles(batch, [file("3.jpg")]).added[0]!;
      await tick(10);
      expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
      expect(itemsOf(queue).find((i) => i.key === late)!.status).toBe("waiting");
      // Retry on the stopped one: it goes back in line, and it's a try again for the queue.
      queue.retry(added[1]!);
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      expect(queue.getSnapshot().held).toBeNull();
    });

    it("goes on with the other photos when one has run out of tries (its stored file expired)", async () => {
      const { api } = makeApi();
      let clock = Date.now();
      const realStart = api.startMediaUpload.getMockImplementation()!;
      // a.jpg's stored file is only taken for a few minutes; the others for hours.
      api.startMediaUpload.mockImplementation((async (input: { filename: string }) => {
        const started = await realStart();
        if (input.filename === "a.jpg") {
          started.media_upload.expires_at = new Date(Date.now() - 1000).toISOString();
        }
        return started;
      }) as unknown as typeof realStart);
      const missing = () =>
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "upload_missing",
          message: "We didn't receive the file.",
        });
      api.finalizeMediaUpload
        .mockRejectedValueOnce(missing())
        .mockRejectedValueOnce(missing())
        .mockRejectedValueOnce(expired());
      const queue = makeQueue(api, { sendAtOnce: 1, now: () => clock });
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [a, b, c] = queue.addFiles(batch, [file("a.jpg"), file("b.jpg"), file("c.jpg")]).added;
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      // a.jpg's answers: its file goes missing twice (sent again each time), then the sign-in runs out.
      queue.answer(batch, { [a!]: ANSWERS });
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(3);
      queue.answer(batch, { [b!]: ANSWERS, [c!]: ANSWERS });
      // Meanwhile a.jpg's stored file expired, and it has no tries left.
      clock += 10 * 60_000;
      queue.tryAgain();
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === a)!.status).toBe("failed"),
      );
      await vi.waitFor(() =>
        expect(
          itemsOf(queue)
            .filter((i) => i.key !== a)
            .every((i) => i.status === "processing"),
        ).toBe(true),
      );
    });

    it("keeps the hold and its backoff when a request from before it works, and starts alone after", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api } = makeApi();
        const queue = makeQueue(api);
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        const [a, b] = queue.addFiles(batch, [file("a.jpg"), file("b.jpg")]).added;
        await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
        // a.jpg's answers hit the expired sign-in; b.jpg's, already out, work a moment later.
        let finishB: () => void = () => {};
        const realFinalize = api.finalizeMediaUpload.getMockImplementation()!;
        api.finalizeMediaUpload
          .mockImplementationOnce(async () => {
            throw expired();
          })
          .mockImplementationOnce(
            (id: string) =>
              new Promise((resolve) => {
                finishB = () => resolve(realFinalize(id));
              }),
          );
        queue.answer(batch, { [a!]: ANSWERS, [b!]: ANSWERS });
        await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
        finishB();
        await vi.waitFor(() =>
          expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("processing"),
        );
        expect(queue.getSnapshot().held).toBe("sign_in");

        // Three more photos wait under the hold; the timer's try goes alone, and fails again.
        queue.addFiles(batch, [file("c.jpg"), file("d.jpg"), file("e.jpg")]);
        await vi.advanceTimersByTimeAsync(100);
        const before = api.startMediaUpload.mock.calls.length;
        api.finalizeMediaUpload.mockImplementationOnce(async () => {
          throw expired();
        });
        await vi.advanceTimersByTimeAsync(15_000);
        await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
        expect(api.startMediaUpload.mock.calls.length - before).toBe(0);
        // The backoff wasn't reset by b.jpg's success: the next try is 30 s away, not 15.
        await vi.advanceTimersByTimeAsync(16_000);
        expect(queue.getSnapshot().held).toBe("sign_in");
      } finally {
        vi.useRealTimers();
      }
    });

    it("drops the banner once nothing is left to wait for, and the next upload still goes alone", async () => {
      const { api } = makeApi();
      api.startMediaUpload.mockRejectedValueOnce(expired());
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [only] = queue.addFiles(batch, [file("only.jpg")]).added;
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      queue.stop(only!);
      expect(queue.getSnapshot().held).toBeNull();

      // The next request tries the sign-in alone; the rest wait until it has worked.
      const realStart = api.startMediaUpload.getMockImplementation()!;
      let letGo: () => void = () => {};
      api.startMediaUpload.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            letGo = () => resolve(realStart());
          }),
      );
      const before = api.startMediaUpload.mock.calls.length;
      queue.addFiles(batch, [file("1.jpg"), file("2.jpg"), file("3.jpg")]);
      await vi.waitFor(() => expect(api.startMediaUpload.mock.calls.length - before).toBe(1));
      await tick(20);
      expect(api.startMediaUpload.mock.calls.length - before).toBe(1);
      letGo();
      await vi.waitFor(() => expect(api.startMediaUpload.mock.calls.length - before).toBe(3));
    });
  });

  describe("CodeRabbit review (slice M-Q1)", () => {
    it("takes the photo already made when the answers' reply was lost, instead of sending it again", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      // The answers reach the server, but the reply is lost on the way back.
      const realFinalize = api.finalizeMediaUpload.getMockImplementation()!;
      api.finalizeMediaUpload.mockImplementationOnce(async (id: string) => {
        await realFinalize(id);
        throw new AdminApiError({
          status: 0,
          error: "upload_failed",
          code: "api_unreachable",
          message: "Offline.",
        });
      });
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
      // Retry: the server says it's already finished; the queue asks and takes that photo.
      api.finalizeMediaUpload.mockRejectedValueOnce(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "upload_not_pending",
          message: "This upload was already finished.",
        }),
      );
      queue.retry(key!);
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      expect(itemsOf(queue)[0]!.photo?.id).toBe(101);
      expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
      statuses.set("up-1", "ready");
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
      expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    });

    it("sends again only when the upload truly expired with no photo made", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
      statuses.set("up-1", "expired");
      api.getMediaUploads.mockImplementationOnce((async (ids: string[]) => ({
        media_uploads: ids.map((id) => ({
          media_upload: {
            id,
            purpose: "create" as const,
            status: "expired" as const,
            refusal_reason: null,
            media_asset_id: null,
          },
          media_asset: null,
        })),
      })) as never);
      api.finalizeMediaUpload.mockRejectedValueOnce(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "upload_not_pending",
          message: "This upload took too long and expired. Upload the photo again.",
        }),
      );
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(api.startMediaUpload).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
    });

    it("shows a photo it can't get an answer about as unknown after 5 tries, and Retry asks again", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      // Every check from here fails; the fifth one ends the waiting, not the fourth or sixth.
      let failed = 0;
      const statusOnFifth: string[] = [];
      api.getMediaUploads.mockImplementation(async () => {
        failed += 1;
        if (failed === 5) queueMicrotask(() => statusOnFifth.push(itemsOf(queue)[0]!.status));
        throw new Error("offline");
      });
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("unknown"));
      expect(failed).toBe(5);
      await tick(20);
      expect(failed).toBe(5);
      expect(itemsOf(queue)[0]).toMatchObject({ retryable: true });
      expect(queue.hasUnsent()).toBe(false);

      api.getMediaUploads.mockReset();
      api.getMediaUploads.mockImplementation(async (ids: string[]) => ({
        media_uploads: ids.map((id) => ({
          media_upload: {
            id,
            purpose: "create" as const,
            status: statuses.get(id) ?? "processing",
            refusal_reason: null,
            media_asset_id: 101,
          },
          media_asset: photo(101),
        })),
      }));
      statuses.set("up-1", "ready");
      queue.retry(key!);
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
    });

    it("lets an unknown photo be removed", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      api.getMediaUploads.mockRejectedValue(new Error("offline"));
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("unknown"));
      queue.remove(key!);
      expect(itemsOf(queue)).toEqual([]);
    });

    it("never replaces the same photo twice at once", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const target = { purpose: "replace" as const, mediaAssetId: 7 };
      const first = queue.createBatch({ label: "Replacement photo", target });
      const second = queue.createBatch({ label: "Replacement photo", target });
      const [a] = queue.addFiles(first, [file("a.jpg")]).added;
      const [b] = queue.addFiles(second, [file("b.jpg")]).added;
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      queue.answer(first, { [a!]: ANSWERS });
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === a)!.status).toBe("processing"),
      );
      queue.answer(second, { [b!]: ANSWERS });
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("failed"),
      );
      expect(itemsOf(queue).find((i) => i.key === b)!.message).toContain("already being replaced");
      expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1);
    });

    it("forgets batches left with no photos, but not one whose dialog is still open", () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const open = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const left = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(left, [file()]).added;
      queue.setOpenBatch(open);
      queue.remove(key!);
      expect(Object.keys(queue.getSnapshot().batches)).toEqual([open]);
      queue.setOpenBatch(null);
      expect(queue.getSnapshot().batches).toEqual({});
    });

    it("ignores a status check from before the latest hold when it works", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api } = makeApi();
        const queue = makeQueue(api);
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        const [a, b] = queue.addFiles(batch, [file("a.jpg"), file("b.jpg")]).added;
        await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
        queue.answer(batch, { [a!]: ANSWERS });
        await vi.waitFor(() =>
          expect(itemsOf(queue).find((i) => i.key === a)!.status).toBe("processing"),
        );
        // A status check goes out and waits; meanwhile b.jpg's answers hit an expired sign-in.
        let answerPoll: () => void = () => {};
        const realPoll = api.getMediaUploads.getMockImplementation()!;
        api.getMediaUploads.mockImplementationOnce(
          (ids: string[]) =>
            new Promise((resolve) => {
              answerPoll = () => resolve(realPoll(ids));
            }),
        );
        // Later checks don't answer here, so only the old one could (wrongly) vouch.
        api.getMediaUploads.mockImplementation(() => new Promise(() => {}));
        await vi.waitFor(() => expect(api.getMediaUploads).toHaveBeenCalled());
        api.finalizeMediaUpload.mockRejectedValueOnce(
          new AdminApiError({
            status: 401,
            error: "unauthorized",
            code: "invalid_staff_token",
            message: "",
          }),
        );
        queue.answer(batch, { [b!]: ANSWERS });
        await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
        // Try again: b.jpg's answers go alone, and wait. Then the old check comes back fine: it
        // started before the hold, so it doesn't lift the one-at-a-time start.
        const realFinalize = api.finalizeMediaUpload.getMockImplementation()!;
        let finishB: () => void = () => {};
        api.finalizeMediaUpload.mockImplementationOnce(
          (id: string) =>
            new Promise((resolve) => {
              finishB = () => resolve(realFinalize(id));
            }),
        );
        queue.tryAgain();
        await vi.waitFor(() =>
          expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("finishing"),
        );
        answerPoll();
        await vi.advanceTimersByTimeAsync(5);
        const before = api.startMediaUpload.mock.calls.length;
        queue.addFiles(batch, [file("c.jpg"), file("d.jpg"), file("e.jpg")]);
        await vi.advanceTimersByTimeAsync(50);
        expect(api.startMediaUpload.mock.calls.length - before).toBe(0);
        // b.jpg's own answers work: now the rest go.
        finishB();
        await vi.waitFor(() => expect(api.startMediaUpload.mock.calls.length - before).toBe(3));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Neon round 6 (slice M-Q1)", () => {
    const expired = () =>
      new AdminApiError({
        status: 401,
        error: "unauthorized",
        code: "invalid_staff_token",
        message: "",
      });

    it("lets a photo be replaced again once the first replacement is ready", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const target = { purpose: "replace" as const, mediaAssetId: 7 };
      const first = queue.createBatch({ label: "Replacement photo", target });
      const [a] = queue.addFiles(first, [file("a.jpg")]).added;
      queue.answer(first, { [a!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      statuses.set("up-1", "ready");
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
      const second = queue.createBatch({ label: "Replacement photo", target });
      const [b] = queue.addFiles(second, [file("b.jpg")]).added;
      queue.answer(second, { [b!]: ANSWERS });
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("processing"),
      );
      expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(2);
    });

    it("refuses a second replacement while the first one's outcome isn't known", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const target = { purpose: "replace" as const, mediaAssetId: 7 };
      const first = queue.createBatch({ label: "Replacement photo", target });
      const [a] = queue.addFiles(first, [file("a.jpg")]).added;
      queue.answer(first, { [a!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      api.getMediaUploads.mockRejectedValue(new Error("offline"));
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("unknown"));
      const second = queue.createBatch({ label: "Replacement photo", target });
      const [b] = queue.addFiles(second, [file("b.jpg")]).added;
      queue.answer(second, { [b!]: ANSWERS });
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("failed"),
      );
      expect(itemsOf(queue).find((i) => i.key === b)!.message).toContain("already being replaced");
    });

    it("shows the ready note after Retry on a photo that was unknown", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      const realPoll = api.getMediaUploads.getMockImplementation()!;
      api.getMediaUploads.mockRejectedValue(new Error("offline"));
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("unknown"));
      // The batch settled once (with nothing ready, so no note).
      expect(queue.getSnapshot().notices).toEqual([]);
      api.getMediaUploads.mockImplementation(realPoll);
      statuses.set("up-1", "ready");
      queue.retry(key!);
      await vi.waitFor(() => expect(queue.getSnapshot().notices).toHaveLength(1));
      expect(queue.getSnapshot().notices[0]!.text).toBe("Your photo is ready.");
    });

    it("doesn't hold again for a refusal that started before the latest hold", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [a, b] = queue.addFiles(batch, [file("a.jpg"), file("b.jpg")]).added;
      await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
      // R1 (a.jpg) is refused at once; R2 (b.jpg), already out, is refused later.
      let refuseR2: () => void = () => {};
      api.finalizeMediaUpload
        .mockImplementationOnce(async () => {
          throw expired();
        })
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              refuseR2 = () => reject(expired());
            }),
        );
      queue.answer(batch, { [a!]: ANSWERS, [b!]: ANSWERS });
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      queue.tryAgain();
      expect(queue.getSnapshot().held).toBeNull();
      refuseR2();
      // R3 (b.jpg again, from since the hold) works: the queue stays un-held and goes on.
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("processing"),
      );
      expect(queue.getSnapshot().held).toBeNull();
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === a)!.status).toBe("processing"),
      );
    });

    it("keeps checking photos when a status check from before the latest hold is refused", async () => {
      const { api, statuses } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [a] = queue.addFiles(batch, [file("a.jpg")]).added;
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
      // The first status check hangs; a later send is refused, so the queue holds.
      let refuseCheck: () => void = () => {};
      api.getMediaUploads.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            refuseCheck = () => reject(expired());
          }),
      );
      queue.answer(batch, { [a!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      await vi.waitFor(() => expect(api.getMediaUploads).toHaveBeenCalled());
      api.startMediaUpload.mockRejectedValueOnce(expired());
      queue.addFiles(batch, [file("b.jpg")]);
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      queue.tryAgain();
      // The old check is refused after the try again: the queue stays un-held and keeps asking.
      refuseCheck();
      statuses.set("up-1", "ready");
      await vi.waitFor(() =>
        expect(itemsOf(queue).find((i) => i.key === a)!.status).toBe("ready"),
      );
      expect(queue.getSnapshot().held).toBeNull();
    });

    it("holds when the sign-in runs out while asking about a lost answer, then finishes", async () => {
      const { api } = makeApi();
      const queue = makeQueue(api);
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("sent"));
      api.finalizeMediaUpload.mockRejectedValueOnce(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "upload_not_pending",
          message: "This upload was already finished.",
        }),
      );
      api.getMediaUploads.mockRejectedValueOnce(expired());
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(queue.getSnapshot().held).toBe("sign_in"));
      expect(itemsOf(queue)[0]!.status).toBe("sent");
      queue.tryAgain();
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe("CodeRabbit round 2 (slice M-Q1)", () => {
    it("asks the server before sending again when an answer's reply was lost and the time ran out", async () => {
      const { api, statuses } = makeApi();
      let clock = Date.now();
      const queue = makeQueue(api, { now: () => clock });
      const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
      const [key] = queue.addFiles(batch, [file()]).added;
      const realFinalize = api.finalizeMediaUpload.getMockImplementation()!;
      // The server takes the answers; the reply is lost.
      api.finalizeMediaUpload.mockImplementationOnce(async (id: string) => {
        await realFinalize(id);
        throw new AdminApiError({
          status: 0,
          error: "upload_failed",
          code: "x",
          message: "Offline.",
        });
      });
      queue.answer(batch, { [key!]: ANSWERS });
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
      // Hours later, after the answer window: Retry asks first and takes the photo made.
      clock += 7 * 3_600_000;
      queue.retry(key!);
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
      expect(api.startMediaUpload).toHaveBeenCalledTimes(1);
      expect(api.finalizeMediaUpload).toHaveBeenCalledTimes(1);
      statuses.set("up-1", "ready");
      await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("ready"));
    });

    it("frees the sending slot when an answer's reply never comes, and Retry checks first", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api } = makeApi();
        const queue = makeQueue(api, { sendAtOnce: 1 });
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        const [a, b] = queue.addFiles(batch, [file("a.jpg"), file("b.jpg")]).added;
        await vi.waitFor(() => expect(itemsOf(queue).every((i) => i.status === "sent")).toBe(true));
        api.finalizeMediaUpload.mockImplementationOnce(() => new Promise(() => {}));
        queue.answer(batch, { [a!]: ANSWERS, [b!]: ANSWERS });
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("finishing"));
        await vi.advanceTimersByTimeAsync(60_000);
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("failed"));
        expect(itemsOf(queue)[0]!.retryable).toBe(true);
        // The other photo got the slot.
        await vi.waitFor(() =>
          expect(itemsOf(queue).find((i) => i.key === b)!.status).toBe("processing"),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts a status reply that never comes as a failed check", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api } = makeApi();
        const queue = makeQueue(api);
        const batch = queue.createBatch({ label: "Photos", target: { purpose: "create" } });
        const [key] = queue.addFiles(batch, [file()]).added;
        queue.answer(batch, { [key!]: ANSWERS });
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("processing"));
        api.getMediaUploads.mockImplementation(() => new Promise(() => {}));
        for (let i = 0; i < 5; i += 1) await vi.advanceTimersByTimeAsync(30_100);
        await vi.waitFor(() => expect(itemsOf(queue)[0]!.status).toBe("unknown"));
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
