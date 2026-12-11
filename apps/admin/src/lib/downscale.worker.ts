import { SHRINK_JPEG_QUALITY, shrinkPlan } from "./shrinkPlan";

/**
 * Shrinks one photo off the main thread (slice M-Q1), so the page stays responsive while a
 * 12 MP phone photo is opened and saved again. It answers `keep` when the photo should go up as it
 * is, the new file when it was shrunk, or an error; downscale.ts then sends the original.
 */
export interface ShrinkRequest {
  id: number;
  file: Blob;
  contentType: string;
}

export type ShrinkResponse =
  | { id: number; keep: true }
  | { id: number; blob: Blob; type: "image/jpeg" | "image/png" }
  | { id: number; error: string };

// The worker's global scope, typed by hand: the admin compiles against the DOM library only.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ShrinkRequest>) => void) | null;
  postMessage: (message: ShrinkResponse) => void;
};

scope.onmessage = async (event: MessageEvent<ShrinkRequest>) => {
  const { id, file, contentType } = event.data;
  const reply = (message: ShrinkResponse) => scope.postMessage(message);
  let bitmap: ImageBitmap | null = null;
  try {
    // The photo as it should look: turned by its EXIF orientation, like the phone shows it.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const plan = shrinkPlan({
      contentType,
      size: file.size,
      width: bitmap.width,
      height: bitmap.height,
    });
    if (plan.action === "keep") {
      reply({ id, keep: true });
      return;
    }
    const canvas = new OffscreenCanvas(plan.width, plan.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    if (plan.type === "image/jpeg") {
      // A JPEG has no transparency: anything see-through becomes white, not black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, plan.width, plan.height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, plan.width, plan.height);
    bitmap.close();
    bitmap = null;
    const blob = await canvas.convertToBlob(
      plan.type === "image/jpeg"
        ? { type: plan.type, quality: SHRINK_JPEG_QUALITY }
        : { type: plan.type },
    );
    reply({ id, blob, type: plan.type });
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    // The decoded photo is the biggest thing in memory: freed on every path.
    bitmap?.close();
  }
};
