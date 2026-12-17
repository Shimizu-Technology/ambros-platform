// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstPaint } from "./firstPaint";
import { dismissRetryNotice, recoverFromFailedLoad, watchForLeaving } from "./recoverLoad";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  dismissRetryNotice();
  sessionStorage.clear();
});

describe("recoverFromFailedLoad", () => {
  const reload = vi.fn();
  beforeEach(() => {
    reload.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "window",
      new Proxy(window, {
        get: (target, key) => {
          if (key === "location") return { pathname: "/about", reload };
          const value = Reflect.get(target, key) as unknown;
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
    );
  });
  const notice = () => document.getElementById("load-retry");

  it("reloads once per address, then offers to try again", () => {
    recoverFromFailedLoad(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();

    recoverFromFailedLoad(new Error("gone"));
    recoverFromFailedLoad(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll("#load-retry")).toHaveLength(1);

    notice()!.querySelector("button")!.click();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("stays on the page when offline", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    recoverFromFailedLoad(new Error("offline"));
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).not.toBeNull();
  });

  it("doesn't interrupt a visitor who is following a link", () => {
    vi.useFakeTimers();
    watchForLeaving();
    window.dispatchEvent(new Event("beforeunload"));
    recoverFromFailedLoad(new Error("cancelled"));
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
    // The navigation never happened.
    vi.advanceTimersByTime(5000);
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).not.toBeNull();
    window.dispatchEvent(new Event("pageshow"));
  });

  it("never reloads when the tab can't remember that it did", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      clear() {},
    });
    recoverFromFailedLoad(new Error("gone"));
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).not.toBeNull();
  });
});

describe("firstPaint", () => {
  class Observer {
    static supportedEntryTypes = ["paint"];
    static last: Observer;
    disconnect = vi.fn();
    observe = vi.fn();
    constructor(public report: (list: unknown) => void) {
      Observer.last = this;
    }
  }

  it("resolves on the first contentful paint and clears its timer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("PerformanceObserver", Observer);
    const painted = firstPaint();
    Observer.last.report({ getEntriesByName: () => [{}] });
    await painted;
    expect(Observer.last.disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after a second in a hidden tab and stops watching", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("PerformanceObserver", Observer);
    const painted = firstPaint();
    vi.advanceTimersByTime(1000);
    await painted;
    expect(Observer.last.disconnect).toHaveBeenCalled();
  });

  it("uses the next frame in a browser without paint timing", async () => {
    for (const missing of [undefined, Object.assign(class {}, { supportedEntryTypes: [] })]) {
      vi.stubGlobal("PerformanceObserver", missing);
      const started = performance.now();
      await firstPaint();
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});
