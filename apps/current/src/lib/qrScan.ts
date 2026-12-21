import { bareLegacyCode, legacyPayload, legacyScan } from "./legacyCode";
import { getApiBaseUrl } from "./config";

/**
 * In-app QR scanning on the Scan tab. The camera starts only when the member taps "Scan with
 * camera", and every track stops as soon as a code is read, the member leaves the tab, the page is
 * hidden, or the screen unmounts. Decoding uses the browser's BarcodeDetector where it reads QR
 * codes, else jsQR, loaded only when the camera starts (iOS Safari has no BarcodeDetector).
 *
 * Only our codes count: the printed short link `<API base>/s/<code>` (the exact origin) or a bare
 * printed code. Anything else is ignored: a decoded URL is never opened, fetched or shown, and a
 * decoded value is never logged. An accepted code goes to the same pending-code path as
 * the phone-camera route (scanCode.ts).
 */

/** RewardQrToken::FORMAT: 28 Crockford base32 characters. */
const PRINTED_CODE = /^[0-9A-HJKMNP-TV-Z]{28}$/;
/** RewardQrToken::MAX_INPUT_LENGTH. */
const MAX_INPUT_LENGTH = 64;
/** Whitespace or a control character inside a URL (URL parsing would silently drop some). */
const hasUnsafeUrlChar = (value: string) =>
  /\s/.test(value) || [...value].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);

/** RewardQrToken.normalize: ignores case, spaces and hyphens, reads O, I and L as 0, 1 and 1. */
export function normalizePrintedCode(raw: string): string | null {
  if (raw.length > MAX_INPUT_LENGTH) return null;
  const candidate = raw
    .toUpperCase()
    .replace(/[- \t\r\n]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return PRINTED_CODE.test(candidate) ? candidate : null;
}

/**
 * The code in a decoded QR value, or null when it isn't one of ours. `apiBase` is the configured
 * API base; with none, only a bare printed code is accepted.
 */
export function acceptScannedValue(raw: string, apiBase: string = getApiBaseUrl()): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value))
    return bareLegacyCode(value) ?? normalizePrintedCode(value);
  if (hasUnsafeUrlChar(value)) return null;
  if (/^https:\/\/[^/?#@\\]+\/[^#\\]*$/i.test(value)) {
    try {
      const url = new URL(value);
      const legacy = legacyScan(url);
      if (legacy && legacyPayload(legacy) && url.href === value) return legacy;
    } catch {
      return null;
    }
  }
  if (!apiBase) return null;
  let base: URL;
  try {
    base = new URL(apiBase);
  } catch {
    return null;
  }
  // Read the raw text, not a parsed URL: parsing would quietly fold `/s/../s/X`, `\` and the like
  // into a matching path. Scheme and host compare case-insensitively, as URLs do.
  const basePath = base.pathname.replace(/\/+$/, "");
  const escapedPath = basePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = value.match(
    new RegExp(`^([a-z]+://[^/?#@\\\\]+)${escapedPath}/s/([0-9A-HJKMNP-TV-Z]{28})$`, "i"),
  );
  if (!match?.[1] || !match[2]) return null;
  let origin: string;
  try {
    origin = new URL(match[1]).origin;
  } catch {
    return null;
  }
  const token = match[2];
  // The path itself is case-sensitive (`/S/` isn't the short link).
  if (value.slice(match[1].length) !== `${basePath}/s/${token}`) return null;
  return origin === base.origin && PRINTED_CODE.test(token) ? token : null;
}

export type CameraFailure = "denied" | "no_camera" | "unsupported" | "failed";

interface Decoder {
  decode(video: HTMLVideoElement): Promise<string[]>;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}
interface BarcodeDetectorCtor {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?(): Promise<string[]>;
}

/** Frames are scaled down to this longest side before jsQR reads them. */
const JSQR_MAX_SIDE = 640;

async function createDecoder(): Promise<Decoder> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (Detector) {
    try {
      const formats = (await Detector.getSupportedFormats?.()) ?? [];
      if (formats.includes("qr_code")) {
        const detector = new Detector({ formats: ["qr_code"] });
        return {
          decode: async (video) => (await detector.detect(video)).map((b) => b.rawValue),
        };
      }
    } catch {
      // Fall through to jsQR.
    }
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return {
    async decode(video) {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!ctx || !w || !h) return [];
      const scale = Math.min(1, JSQR_MAX_SIDE / Math.max(w, h));
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(frame.data, frame.width, frame.height, {
        inversionAttempts: "dontInvert",
      });
      return found?.data ? [found.data] : [];
    },
  };
}

function failureOf(error: unknown): CameraFailure {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no_camera";
  return "failed";
}

/** How often a frame is read while the camera runs (ms). */
const SCAN_INTERVAL_MS = 150;

export interface QrCamera {
  /** Stops every track and the read loop. Safe to call more than once. */
  stop(): void;
}

/**
 * Asks for the back camera and reads QR values from it. Call from the tap itself.
 * `getVideo` is read once the stream arrives (React has rendered the preview by then).
 * `onValue` gets each decoded value and returns true to stop (the value was a code of ours).
 */
export function startQrCamera({
  getVideo,
  onValue,
  onFailure,
  onStarted,
  mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices,
}: {
  getVideo: () => HTMLVideoElement | null;
  onValue: (value: string) => boolean;
  onFailure: (failure: CameraFailure) => void;
  onStarted?: () => void;
  mediaDevices?: Pick<MediaDevices, "getUserMedia">;
}): QrCamera {
  let stopped = false;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let video: HTMLVideoElement | null = null;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  };

  if (typeof mediaDevices?.getUserMedia !== "function") {
    stopped = true;
    queueMicrotask(() => onFailure("unsupported"));
    return { stop };
  }

  const decoder = createDecoder();
  // Don't let an early stop leave an unhandled rejection behind.
  decoder.catch(() => undefined);

  void (async () => {
    try {
      const s = await mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (stopped) {
        s.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = s;
      video = getVideo();
      if (!video) throw new Error("no preview");
      video.srcObject = s;
      try {
        await video.play();
      } catch {
        // A preview that won't play is a camera that didn't start: fall back, don't read blind.
        throw Object.assign(new Error("preview did not play"), { name: "PlayError" });
      }
      const reader = await decoder;
      if (stopped) return;
      onStarted?.();
      const tick = async () => {
        if (stopped || !video) return;
        if (video.readyState >= 2) {
          try {
            for (const value of await reader.decode(video)) {
              if (stopped) return;
              if (onValue(value)) {
                stop();
                return;
              }
            }
          } catch {
            // A frame that can't be read is skipped; the next one is tried.
          }
        }
        if (!stopped) timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    } catch (error) {
      if (stopped) return;
      stop();
      onFailure(failureOf(error));
    }
  })();

  return { stop };
}
