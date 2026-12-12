import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptScannedValue, normalizePrintedCode, startQrCamera } from "./qrScan";

const API = "https://ambros-api.shimizu-technology.com";
const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";

describe("acceptScannedValue", () => {
  it("takes the code from our printed short link", () => {
    expect(acceptScannedValue(`${API}/s/${CODE}`, API)).toBe(CODE);
    expect(acceptScannedValue(`  ${API}/s/${CODE}\n`, API)).toBe(CODE);
    // Scheme and host are case-insensitive in a URL; the API origin still has to match.
    expect(acceptScannedValue(`HTTPS://AMBROS-API.SHIMIZU-TECHNOLOGY.COM/s/${CODE}`, API)).toBe(
      CODE,
    );
  });

  it("takes a bare printed code, grouped or not, like the API's typed-code rule", () => {
    expect(acceptScannedValue(CODE, API)).toBe(CODE);
    expect(acceptScannedValue("7k2m-9qxr-4htw-3n8d-pz6v-1bc5-je0a", API)).toBe(CODE);
    // Crockford look-alikes read as digits.
    expect(acceptScannedValue("7K2M9QXR4HTW3N8DPZ6V1BC5JEOA", API)).toBe(CODE);
    expect(acceptScannedValue(CODE, "")).toBe(CODE);
  });

  it("ignores someone else's URL, even one carrying a code-shaped path", () => {
    for (const value of [
      `https://example.com/s/${CODE}`,
      "https://example.com/",
      `http://ambros-api.shimizu-technology.com/s/${CODE}`,
      `https://ambros-api.shimizu-technology.com:8443/s/${CODE}`,
      `https://evil.example/?u=${API}/s/${CODE}`,
      `javascript:alert("${CODE}")`,
      `mailto:${CODE}@example.com`,
    ]) {
      expect(acceptScannedValue(value, API), value).toBeNull();
    }
  });

  it("ignores lookalike hosts and smuggled origins", () => {
    for (const value of [
      `https://ambros-api.shimizu-technology.com.evil.example/s/${CODE}`,
      `https://ambros-api-shimizu-technology.com/s/${CODE}`,
      `https://ambros-api.shimizu-technology.co/s/${CODE}`,
      `https://ambros-api.shimizu-technology.com@evil.example/s/${CODE}`,
      `https://user:pw@ambros-api.shimizu-technology.com/s/${CODE}`,
      `https://xn--ambros-api-shimizu-technology-com.example/s/${CODE}`,
      `https://ambros-api.shimizu-technology.com\n.evil.example/s/${CODE}`,
    ]) {
      expect(acceptScannedValue(value, API), value).toBeNull();
    }
  });

  it("ignores our host with the wrong path, a query, a fragment or a bad code", () => {
    for (const value of [
      `${API}/x/${CODE}`,
      `${API}/s/${CODE}/`,
      `${API}/S/${CODE}`,
      `${API}\\s\\${CODE}`,
      `${API}/s/${CODE}?utm=1`,
      `${API}/s/${CODE}#x`,
      `${API}/s/${CODE.toLowerCase()}`,
      `${API}/s/${CODE.slice(1)}`,
      `${API}/s/${CODE}U`,
      `${API}/s/../s/${CODE}`,
      `${API}/api/v1/rewards/claims`,
    ]) {
      expect(acceptScannedValue(value, API), value).toBeNull();
    }
  });

  it("ignores garbage and near-misses", () => {
    for (const value of [
      "",
      "   ",
      "hello world",
      CODE.slice(0, 27),
      `${CODE}0`,
      "7K2M9QXR4HTW3N8DPZ6V1BC5JEUA", // U isn't in the alphabet
      "SAMPLE - NOT A REAL CODE",
      "x".repeat(500),
      "\u0000".repeat(28),
    ]) {
      expect(acceptScannedValue(value, API), JSON.stringify(value)).toBeNull();
    }
  });

  it("with no API base, accepts no URL at all", () => {
    expect(acceptScannedValue(`${API}/s/${CODE}`, "")).toBeNull();
  });
});

describe("normalizePrintedCode", () => {
  it("refuses input longer than the API would read", () => {
    expect(normalizePrintedCode(`${CODE}${" ".repeat(40)}`)).toBeNull();
  });
});

/** A fake camera: getUserMedia resolves with one track whose stop is recorded. */
function fakeMedia() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  return { track, stream, mediaDevices: { getUserMedia } };
}

function fakeVideo() {
  return {
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    srcObject: null as MediaStream | null,
    play: vi.fn(async () => undefined),
    pause: vi.fn(),
  } as unknown as HTMLVideoElement;
}

/** BarcodeDetector stand-in returning `values` in order, one per frame. */
function stubDetector(values: string[]) {
  const detect = vi.fn(async () => {
    const v = values.shift();
    return v === undefined ? [] : [{ rawValue: v }];
  });
  class Detector {
    static getSupportedFormats = async () => ["qr_code"];
    detect = detect;
  }
  vi.stubGlobal("BarcodeDetector", Detector);
  return detect;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("startQrCamera", () => {
  it("asks for the back camera and stops every track once a value is accepted", async () => {
    stubDetector(["https://example.com/", CODE]);
    const { track, stream, mediaDevices } = fakeMedia();
    const video = fakeVideo();
    const onValue = vi.fn((v: string) => v === CODE);
    startQrCamera({ getVideo: () => video, onValue, onFailure: vi.fn(), mediaDevices });
    await vi.waitFor(() => expect(onValue).toHaveBeenCalledTimes(2));
    expect(mediaDevices.getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    expect(onValue.mock.calls.map((c) => c[0])).toEqual(["https://example.com/", CODE]);
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    expect(stream.getTracks()[0]!.stop).toHaveBeenCalledTimes(1);
  });

  it("stop() before the stream arrives still stops its tracks when it does", async () => {
    stubDetector([]);
    let resolve: (s: MediaStream) => void = () => {};
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((r) => (resolve = r)));
    const camera = startQrCamera({
      getVideo: fakeVideo,
      onValue: () => false,
      onFailure: vi.fn(),
      mediaDevices: { getUserMedia },
    });
    camera.stop();
    resolve({ getTracks: () => [track] } as unknown as MediaStream);
    await flush();
    expect(track.stop).toHaveBeenCalled();
  });

  it("stop() ends the read loop and the tracks", async () => {
    const detect = stubDetector([]);
    const { track, mediaDevices } = fakeMedia();
    const camera = startQrCamera({
      getVideo: fakeVideo,
      onValue: () => false,
      onFailure: vi.fn(),
      mediaDevices,
    });
    await vi.waitFor(() => expect(detect).toHaveBeenCalled());
    camera.stop();
    const reads = detect.mock.calls.length;
    await new Promise((r) => setTimeout(r, 400));
    expect(detect.mock.calls.length).toBe(reads);
    expect(track.stop).toHaveBeenCalled();
  });

  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "no_camera"],
    ["OverconstrainedError", "no_camera"],
    ["NotReadableError", "failed"],
  ])("maps a %s to %s", async (name, failure) => {
    stubDetector([]);
    const onFailure = vi.fn();
    const getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error("no"), { name });
    });
    startQrCamera({
      getVideo: fakeVideo,
      onValue: () => false,
      onFailure,
      mediaDevices: { getUserMedia },
    });
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith(failure));
  });

  it("a preview that won't play is a start failure: tracks stop, no reading", async () => {
    const detect = stubDetector([CODE]);
    const { track, mediaDevices } = fakeMedia();
    const video = fakeVideo();
    (video.play as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error("no"), { name: "NotAllowedError" }),
    );
    const onFailure = vi.fn();
    const onStarted = vi.fn();
    const onValue = vi.fn(() => true);
    startQrCamera({ getVideo: () => video, onValue, onFailure, onStarted, mediaDevices });
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith("failed"));
    expect(onStarted).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    await new Promise((r) => setTimeout(r, 300));
    expect(detect).not.toHaveBeenCalled();
    expect(onValue).not.toHaveBeenCalled();
  });

  it("reports unsupported when there's no getUserMedia", async () => {
    const onFailure = vi.fn();
    startQrCamera({
      getVideo: fakeVideo,
      onValue: () => false,
      onFailure,
      mediaDevices: {} as Pick<MediaDevices, "getUserMedia">,
    });
    await flush();
    expect(onFailure).toHaveBeenCalledWith("unsupported");
  });
});
