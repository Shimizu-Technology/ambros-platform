// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureScanCodeFromUrl, setPendingScanCode, takePendingScanCode } from "./scanCode";

afterEach(() => {
  setPendingScanCode(null);
  vi.useRealTimers();
});

const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";

describe("captureScanCodeFromUrl", () => {
  it("recovers the code from tab storage without renewing the deadline or writing a URL", () => {
    vi.useFakeTimers();
    const history = { replaceState: vi.fn() };
    const clean = { pathname: "/scan", hash: "" };
    setPendingScanCode(CODE);
    const saved = sessionStorage.getItem("cg_pending_scan_v1")!;
    expect(saved).toContain(CODE);
    expect(JSON.stringify(localStorage)).not.toContain(CODE);
    setPendingScanCode(null);
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toBeNull();
    vi.advanceTimersByTime(9 * 60_000);
    sessionStorage.setItem("cg_pending_scan_v1", saved);
    captureScanCodeFromUrl(clean, history);
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toBe(saved);
    vi.advanceTimersByTime(60_000);
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toBeNull();
    expect(takePendingScanCode()).toBeNull();
    sessionStorage.setItem("cg_pending_scan_v1", saved);
    captureScanCodeFromUrl(clean, history);
    expect(takePendingScanCode()).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("accepts the same card after a suspended tab misses the expiry timer", () => {
    vi.useFakeTimers();
    setPendingScanCode(CODE);
    // Move the wall clock without running the pending callback.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    setPendingScanCode(CODE);
    vi.advanceTimersByTime(9 * 60_000);
    expect(takePendingScanCode()).toBe(CODE);
  });

  it("takes the code from /scan#code= and strips it from the address bar", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: `#code=${CODE}` }, history)).toBe(
      CODE,
    );
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
    expect(takePendingScanCode()).toBe(CODE);
    expect(takePendingScanCode()).toBeNull();
  });

  it("treats /scan/ like /scan", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan/", hash: `#code=${CODE}` }, history)).toBe(
      CODE,
    );
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });

  it("takes the code from an in-app /s/:code path", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: `/s/${CODE}`, hash: "" }, history)).toBe(CODE);
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });

  it("leaves every other URL alone", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: "" }, history)).toBeNull();
    expect(captureScanCodeFromUrl({ pathname: "/events", hash: "#code=X" }, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("strips an empty #code= too, without keeping anything", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: "#code=" }, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });
});
