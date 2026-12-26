// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients } from "../data/clients";
import type { ScanClient } from "../data/claims";
import { peekPendingScanCode, setPendingScanCode } from "../lib/scanCode";
import { tokenStore, type RewardsApi } from "../lib/rewardsApi";
import type { Session } from "../state/AppState";

// The Scan tab's in-app camera: it starts only on "Scan with camera", reads only our codes into
// the same claim path as the printed-QR route, and every track stops on a read, on leaving the
// tab, when the page is hidden and on unmount.

const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";
const DEMO: Session = { status: "member", kind: "demo" };

const rewardsApi = {
  available: false,
  restore: vi.fn(async () => null),
} as unknown as RewardsApi;

/** Values the stand-in BarcodeDetector returns, one per frame. */
let frames: string[] = [];
let track: { stop: ReturnType<typeof vi.fn> };
let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  frames = [];
  track = { stop: vi.fn() };
  getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
  vi.stubGlobal(
    "BarcodeDetector",
    class {
      static getSupportedFormats = async () => ["qr_code"];
      detect = async () => {
        const v = frames.shift();
        return v === undefined ? [] : [{ rawValue: v }];
      };
    },
  );
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  // jsdom has no media playback.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
});

afterEach(() => {
  cleanup();
  tokenStore.writeHint(false);
  setPendingScanCode(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { mediaDevices?: unknown }).mediaDevices;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

function scanClient() {
  const claim = vi.fn<ScanClient["claim"]>(async () => ({
    ok: true,
    points: 10,
    balance: 40,
    replayed: false,
  }));
  return { source: "demo", label: "spy", accepts: () => true, claim } satisfies ScanClient;
}

function renderScan(session: Session = DEMO) {
  const scan = scanClient();
  const clients = { ...createFixtureClients(), scan };
  render(
    <MemoryRouter initialEntries={["/scan"]}>
      <App clients={clients} rewardsApi={rewardsApi} initialSession={session} />
    </MemoryRouter>,
  );
  return scan;
}

const startButton = () => screen.findByRole("button", { name: "Scan with camera" });

describe("Scan with camera", () => {
  it("asks for the camera only after the tap", async () => {
    renderScan();
    const button = await startButton();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
    fireEvent.click(button);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    await vi.waitFor(() => expect(screen.getByTestId("scan-cam").hidden).toBe(false));
    expect(await screen.findByText("Point your camera at the QR on the code card.")).toBeTruthy();
  });

  it("claims our short link through the normal claim path and stops the camera", async () => {
    const scan = renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    // No API base in the unit build, so the bare printed code is what counts here.
    act(() => {
      frames.push(CODE);
    });
    await screen.findByTestId("scan-result");
    expect(scan.claim).toHaveBeenCalledTimes(1);
    expect(scan.claim).toHaveBeenCalledWith(CODE);
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
  });

  it("ignores someone else's code with a quiet hint and keeps scanning", async () => {
    const scan = renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    act(() => {
      frames.push("https://example.com/promo", "hello");
    });
    expect(await screen.findByText("That’s not a Current Guam code.")).toBeTruthy();
    expect(scan.claim).not.toHaveBeenCalled();
    expect(track.stop).not.toHaveBeenCalled();
    // Nothing decoded is shown or followed.
    expect(document.body.textContent).not.toContain("example.com");
  });

  it("holds a visitor's code for Join, as the printed-QR route does", async () => {
    const scan = renderScan({ status: "visitor" });
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    act(() => {
      frames.push(CODE);
    });
    // The Join sheet opens with the code waiting in memory, unclaimed.
    await vi.waitFor(() => expect(screen.getByTestId("sheet").className).toMatch(/\bopen\b/));
    expect(peekPendingScanCode()).toBe(CODE);
    expect(scan.claim).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });

  it("a held code stays put: the camera is stopped while Join is open, so a second read can't replace it", async () => {
    const A = CODE;
    const B = "0000000000000000000000000Z00";
    renderScan({ status: "visitor" });
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    act(() => {
      frames.push(A, B);
    });
    await vi.waitFor(() => expect(screen.getByTestId("sheet").className).toMatch(/\bopen\b/));
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
    await new Promise((r) => setTimeout(r, 400));
    expect(frames).toEqual([B]);
    expect(peekPendingScanCode()).toBe(A);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it.each(["Join", "Sign in"])("stops when the %s sheet opens", async (name) => {
    renderScan({ status: "visitor" });
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    fireEvent.click(screen.getByRole("button", { name }));
    await vi.waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
  });

  it("a preview that won't play shows the fallback and stops the tracks", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("no"));
    renderScan();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("scan-cam-failed")).textContent).toContain(
      "The camera didn’t start.",
    );
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
    expect(screen.getByRole("button", { name: "Type the code instead" })).toBeTruthy();
  });

  it("stops when the page is hidden", async () => {
    renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByTestId("scan-cam").hidden).toBe(true);
    expect(await startButton()).toBeTruthy();
  });

  it("stops when the member leaves the Scan tab", async () => {
    renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    fireEvent.click(screen.getAllByRole("link", { name: /Rewards/ })[0]!);
    expect(track.stop).toHaveBeenCalled();
  });

  it("stops on unmount", async () => {
    renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    cleanup();
    expect(track.stop).toHaveBeenCalled();
  });

  it("stops when the member switches to typing the code", async () => {
    renderScan();
    fireEvent.click(await startButton());
    await screen.findByText("Point your camera at the QR on the code card.");
    fireEvent.click(screen.getByRole("button", { name: "Type the code instead" }));
    expect(track.stop).toHaveBeenCalled();
  });

  it("explains a denied camera calmly and keeps the other ways in", async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    renderScan();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("scan-cam-failed")).textContent).toContain(
      "Camera access is off",
    );
    expect(screen.getByTestId("scan-cam-failed").textContent).toMatch(
      /Safari.*Website Settings.*Android Chrome.*Permissions.*Camera/,
    );
    expect(screen.getByTestId("scan-how").textContent).toContain("Type the code instead");
    expect(screen.getByRole("button", { name: "Type the code instead" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try the camera again" })).toBeTruthy();
  });

  it("says so when the browser has no camera API, and drops the camera button", async () => {
    delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    renderScan();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("scan-cam-failed")).textContent).toContain(
      "can’t use the camera",
    );
    expect(screen.queryByRole("button", { name: "Scan with camera" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try the camera again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Type the code instead" })).toBeTruthy();
  });
});
