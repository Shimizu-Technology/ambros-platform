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
});
