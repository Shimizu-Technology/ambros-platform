import {
  SHRINK_JPEG_QUALITY,
  shouldTryShrink,
  shrinkPlan,
  shrunkIsSmaller,
  shrunkName,
} from "./shrinkPlan";
import type { ShrinkRequest, ShrinkResponse } from "./downscale.worker";

/**
 * Shrinks a photo before it's sent (slice M-Q1; the rules are in shrinkPlan.ts). It runs in a Web
 * Worker where the browser has OffscreenCanvas (Safari 16.4+, Chrome, Firefox, Edge), otherwise on
 * the page with a plain canvas. Anything that goes wrong, or takes longer than SHRINK_TIMEOUT_MS,
 * sends the original instead, so nothing is ever worse than sending the file as chosen.
 */
export const SHRINK_TIMEOUT_MS = 5000;

export interface PreparedUpload {
  file: File;
  contentType: string;
  shrunk: boolean;
}

export type PrepareUpload = (file: File, contentType: string) => Promise<PreparedUpload>;

type Outcome = { keep: true } | { blob: Blob; type: "image/jpeg" | "image/png" };

let worker: Worker | null = null;
let workerBroken = false;
let nextRequest = 0;
/** The shrink in flight, so the tray closing down can end it cleanly. */
let inFlight: { end: (reason: string) => void } | null = null;

function workerSupported(): boolean {
  return !workerBroken && typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined";
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./downscale.worker.ts", import.meta.url), { type: "module" });
  }
  return worker;
}

/**
 * Drops `target` (it timed out or broke); the next photo starts a fresh one. Only that worker:
 * a late timer from an earlier one never ends a newer worker busy with another photo.
 */
function dropWorker(target: Worker | null) {
  if (!target || worker !== target) {
    target?.terminate();
    return;
  }
  target.terminate();
  worker = null;
}

/**
 * Ends the shrinking worker (the upload tray was closed down): the shrink in flight stops (its
 * photo would go up as chosen) and its timer is cleared, so it can't end the next worker. The
 * worker isn't marked broken; a later photo starts a new one.
 */
export function disposeShrinkWorker() {
  inFlight?.end("disposed");
  inFlight = null;
  dropWorker(worker);
}

function inWorker(file: File, contentType: string, timeoutMs: number): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    let current: Worker;
    try {
      current = getWorker();
    } catch (error) {
      workerBroken = true;
      reject(error);
      return;
    }
    const id = ++nextRequest;
    const timer = window.setTimeout(() => {
      cleanup();
      dropWorker(current);
      reject(new Error("timeout"));
    }, timeoutMs);
    const onMessage = (event: MessageEvent<ShrinkResponse>) => {
      if (event.data.id !== id) return;
      cleanup();
      const data = event.data;
      if ("error" in data) reject(new Error(data.error));
      else if ("keep" in data) resolve({ keep: true });
      else resolve({ blob: data.blob, type: data.type });
    };
    const onError = (event: Event) => {
      cleanup();
      dropWorker(current);
      // A worker that can't even start (an old browser) isn't tried again this visit.
      workerBroken = true;
      event.preventDefault?.();
      reject(new Error("worker error"));
    };
    const mine = {
      end: (reason: string) => {
        cleanup();
        reject(new Error(reason));
      },
    };
    function cleanup() {
      window.clearTimeout(timer);
      current.removeEventListener("message", onMessage);
      current.removeEventListener("error", onError);
      if (inFlight === mine) inFlight = null;
    }
    inFlight = mine;
    current.addEventListener("message", onMessage);
    current.addEventListener("error", onError);
    const request: ShrinkRequest = { id, file, contentType };
    try {
      current.postMessage(request);
    } catch (error) {
      // The photo couldn't even be handed over: nothing is left waiting, and it goes as chosen.
      cleanup();
      reject(error);
    }
  });
}

/** Opens the photo on the page, turned by its EXIF orientation. */
async function openOnPage(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    source: image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    close: () => URL.revokeObjectURL(url),
  };
}

async function onPage(
  file: File,
  contentType: string,
  stillWanted: () => boolean,
): Promise<Outcome> {
  const opened = await openOnPage(file);
  try {
    // The decode came back after the deadline: the original has gone already, so nothing is
    // encoded (and the decoded photo is freed below).
    if (!stillWanted()) throw new Error("timeout");
    const plan = shrinkPlan({
      contentType,
      size: file.size,
      width: opened.width,
      height: opened.height,
    });
    if (plan.action === "keep") return { keep: true };
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    if (plan.type === "image/jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, plan.width, plan.height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(opened.source, 0, 0, plan.width, plan.height);
    if (!stillWanted()) throw new Error("timeout");
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(
        resolve,
        plan.type,
        plan.type === "image/jpeg" ? SHRINK_JPEG_QUALITY : undefined,
      ),
    );
    if (!blob) throw new Error("no blob");
    return { blob, type: plan.type };
  } finally {
    opened.close();
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      onTimeout?.();
      reject(new Error("timeout"));
    }, timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The file to send: the shrunk one when that helps, otherwise the original. Never throws.
 */
export async function prepareUpload(
  file: File,
  contentType: string,
  timeoutMs: number = SHRINK_TIMEOUT_MS,
): Promise<PreparedUpload> {
  const original: PreparedUpload = { file, contentType, shrunk: false };
  if (!shouldTryShrink(contentType)) return original;
  // One deadline for the whole try, worker and page fallback together.
  const deadline = Date.now() + timeoutMs;
  const left = () => deadline - Date.now();
  let outcome: Outcome | null = null;
  try {
    if (workerSupported()) {
      try {
        outcome = await inWorker(file, contentType, left());
      } catch (error) {
        // Too slow (the page would be no faster), or the tray closed down: send it as chosen.
        // Anything else: try on the page once.
        if (
          error instanceof Error &&
          (error.message === "timeout" || error.message === "disposed")
        ) {
          return original;
        }
        outcome = null;
      }
    }
    if (!outcome && typeof document !== "undefined") {
      if (left() <= 0) return original;
      let wanted = true;
      outcome = await withTimeout(
        onPage(file, contentType, () => wanted && left() > 0),
        left(),
        () => {
          wanted = false;
        },
      );
    }
  } catch {
    return original;
  }
  if (!outcome || "keep" in outcome) return original;
  if (!shrunkIsSmaller(file.size, outcome.blob.size)) return original;
  const shrunk = new File([outcome.blob], shrunkName(file.name, outcome.type), {
    type: outcome.type,
    lastModified: file.lastModified,
  });
  return { file: shrunk, contentType: outcome.type, shrunk: true };
}
