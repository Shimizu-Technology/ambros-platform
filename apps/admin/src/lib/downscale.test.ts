// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareUpload } from "./downscale";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("prepareUpload (slice M-Q1)", () => {
  it("sends the original whenever the photo can't be opened (here, jsdom can't open any)", async () => {
    const file = new File(["synthetic"], "harbor.jpg", { type: "image/jpeg" });
    const prepared = await prepareUpload(file, "image/jpeg");
    expect(prepared).toEqual({ file, contentType: "image/jpeg", shrunk: false });
  });

  it("never opens a WebP", async () => {
    const open = vi.fn();
    vi.stubGlobal("createImageBitmap", open);
    const file = new File(["synthetic"], "logo.webp", { type: "image/webp" });
    const prepared = await prepareUpload(file, "image/webp");
    expect(prepared.file).toBe(file);
    expect(open).not.toHaveBeenCalled();
  });

  it("sends the original when opening the photo throws", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("decode failed");
      }),
    );
    const file = new File(["synthetic"], "IMG_1.HEIC", { type: "image/heic" });
    const prepared = await prepareUpload(file, "image/heic");
    expect(prepared).toEqual({ file, contentType: "image/heic", shrunk: false });
  });

  it("sends the original when opening the photo takes too long", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => new Promise(() => {})),
    );
    const file = new File(["synthetic"], "slow.jpg", { type: "image/jpeg" });
    const prepared = await prepareUpload(file, "image/jpeg", 20);
    expect(prepared.file).toBe(file);
    expect(prepared.shrunk).toBe(false);
  });

  it("keeps a photo the plan says to keep, without drawing it", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 800, height: 600, close })),
    );
    const file = new File(["synthetic"], "small.jpg", { type: "image/jpeg" });
    const prepared = await prepareUpload(file, "image/jpeg");
    expect(prepared.file).toBe(file);
    expect(close).toHaveBeenCalled();
  });

  it("ends a shrink cleanly when the tray closes down, without killing the next worker", async () => {
    vi.useFakeTimers();
    const workers: FakeWorker[] = [];
    class FakeWorker extends EventTarget {
      terminated = false;
      requests: { id: number }[] = [];
      constructor() {
        super();
        workers.push(this);
      }
      postMessage(request: { id: number }) {
        this.requests.push(request);
      }
      terminate() {
        this.terminated = true;
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    try {
      const { disposeShrinkWorker } = await import("./downscale");
      const first = new File(["synthetic"], "first.jpg", { type: "image/jpeg" });
      const firstDone = prepareUpload(first, "image/jpeg");
      expect(workers).toHaveLength(1);
      disposeShrinkWorker();
      expect(workers[0]!.terminated).toBe(true);
      expect((await firstDone).file).toBe(first);

      // A new shrink inside the first one's 5 seconds runs on a new worker, which the first
      // one's timer never ends.
      const second = new File(["synthetic"], "second.jpg", { type: "image/jpeg" });
      const secondDone = prepareUpload(second, "image/jpeg");
      expect(workers).toHaveLength(2);
      const id = workers[1]!.requests[0]!.id;
      workers[1]!.dispatchEvent(new MessageEvent("message", { data: { id, keep: true } }));
      expect((await secondDone).file).toBe(second);
      // Past the first shrink's 5 seconds: its timer is gone, so the new worker lives on.
      await vi.advanceTimersByTimeAsync(6_000);
      expect(workers[1]!.terminated).toBe(false);
      disposeShrinkWorker();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the original when the photo can't be handed to the worker", async () => {
    class ThrowingWorker extends EventTarget {
      postMessage() {
        throw new Error("DataCloneError");
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", ThrowingWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    const { disposeShrinkWorker } = await import("./downscale");
    const file = new File(["synthetic"], "a.jpg", { type: "image/jpeg" });
    const prepared = await prepareUpload(file, "image/jpeg", 50);
    expect(prepared.file).toBe(file);
    disposeShrinkWorker();
  });
});
