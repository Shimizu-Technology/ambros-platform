// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { createElement, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordEarlyInput } from "./earlyInput";
import { firstPaint } from "./firstPaint";
import { lazyPage } from "./lazyPage";
import { dismissRetryNotice, recoverFromFailedLoad, watchForLeaving } from "./recoverLoad";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Later tests start on a page nobody is leaving.
  window.dispatchEvent(new Event("pageshow"));
  dismissRetryNotice();
  sessionStorage.clear();
});

describe("recoverFromFailedLoad", () => {
  const reload = vi.fn();
  const location = { pathname: "/about", reload };
  beforeEach(() => {
    reload.mockReset();
    location.pathname = "/about";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "window",
      new Proxy(window, {
        get: (target, key) => {
          if (key === "location") return location;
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

  it("still reloads after a phone, email or download link, which don't leave the page", () => {
    watchForLeaving();
    for (const [href, download] of [
      ["tel:+16710000100", null],
      ["mailto:name@example.com", null],
      ["/application.pdf", ""],
    ] as const) {
      const link = document.createElement("a");
      link.href = href;
      if (download !== null) link.download = download;
      document.body.append(link);
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      link.remove();
      reload.mockReset();
      sessionStorage.clear();
      recoverFromFailedLoad(new Error("gone"));
      expect(reload, href).toHaveBeenCalledTimes(1);
    }
  });

  it("doesn't count Alt+click, which downloads the link, as leaving", () => {
    watchForLeaving();
    const link = document.createElement("a");
    link.href = "/careers";
    document.body.append(link);
    link.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true, cancelable: true }));
    link.remove();
    recoverFromFailedLoad(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never reloads a page with a form on it, where the visitor's input would go", () => {
    const form = document.createElement("form");
    document.body.append(form);
    recoverFromFailedLoad(new Error("gone"));
    form.remove();
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).not.toBeNull();
  });

  it("reloads for a page chunk only while the visitor still wants that page", async () => {
    const open = async (path: string, then: string, shown: boolean) => {
      let fail: (error: Error) => void = () => {};
      const Page = lazyPage(() => new Promise<() => null>((_, reject) => (fail = reject)));
      const ui = (on: boolean) => createElement(Suspense, null, on && createElement(Page));
      location.pathname = path;
      const view = render(ui(true));
      location.pathname = then;
      view.rerender(ui(shown));
      fail(new Error("gone"));
      await new Promise((resolve) => setTimeout(resolve));
      view.unmount();
    };
    await open("/events", "/careers/driver/apply", false);
    expect(reload).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
    // Another address of the same page: it is still the one they are waiting for.
    await open("/events/one", "/events/two", true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("starts again on return to a page that was left before it started", () => {
    vi.useFakeTimers();
    watchForLeaving();
    const comeBack = () =>
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    document.documentElement.dataset.appReady = "true";
    comeBack();
    expect(reload).not.toHaveBeenCalled();
    delete document.documentElement.dataset.appReady;
    window.dispatchEvent(new Event("beforeunload"));
    recoverFromFailedLoad(new Error("cancelled"));
    comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts a visitor as leaving for a few seconds only", () => {
    vi.useFakeTimers();
    watchForLeaving();
    // A download the server starts also fires beforeunload, and the page stays.
    window.dispatchEvent(new Event("beforeunload"));
    vi.advanceTimersByTime(6000);
    recoverFromFailedLoad(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("drops the waiting notice once a page opens, and never queues two", () => {
    vi.useFakeTimers();
    watchForLeaving();
    window.dispatchEvent(new Event("beforeunload"));
    recoverFromFailedLoad(new Error("cancelled"));
    recoverFromFailedLoad(new Error("cancelled"));
    expect(vi.getTimerCount()).toBe(1);
    dismissRetryNotice();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10000);
    expect(notice()).toBeNull();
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

describe("recordEarlyInput", () => {
  it("lets go of the controls when the app can't start", () => {
    document.body.innerHTML = "<div><button>Menu</button></div>";
    const root = document.querySelector("div")!;
    const tapped = vi.fn();
    root.addEventListener("click", tapped);
    const early = recordEarlyInput(root);
    root.querySelector("button")!.click();
    expect(tapped).not.toHaveBeenCalled();
    early.stop();
    root.querySelector("button")!.click();
    expect(tapped).toHaveBeenCalledTimes(1);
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
