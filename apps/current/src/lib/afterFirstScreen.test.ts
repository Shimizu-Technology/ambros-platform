// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_SCREEN_FALLBACK_MS, afterFirstScreen } from "./afterFirstScreen";

type Entry = { startTime: number; element: Element | null };

/** A stand-in for the browser's largest-paint observer that the test feeds by hand. */
function fakeObserver() {
  const observers: { callback: (list: { getEntries: () => Entry[] }) => void; on: boolean }[] = [];
  class FakeObserver {
    static supportedEntryTypes = ["largest-contentful-paint"];
    private readonly record: (typeof observers)[number];
    constructor(callback: (list: { getEntries: () => Entry[] }) => void) {
      this.record = { callback, on: false };
      observers.push(this.record);
    }
    observe() {
      this.record.on = true;
    }
    disconnect() {
      this.record.on = false;
    }
  }
  const paint = (...entries: Entry[]) => {
    for (const o of observers) if (o.on) o.callback({ getEntries: () => entries });
  };
  return { FakeObserver, paint, observing: () => observers.some((o) => o.on) };
}

describe("afterFirstScreen", () => {
  let main: HTMLElement;
  let logo: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    main = document.createElement("main");
    main.appendChild(document.createElement("h1"));
    logo = document.createElement("img");
    document.body.append(logo, main);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("waits for a largest paint inside the screen, not the header's logo", () => {
    const fake = fakeObserver();
    vi.stubGlobal("PerformanceObserver", fake.FakeObserver);
    const run = vi.fn();
    afterFirstScreen(run, () => main);

    fake.paint({ startTime: 90, element: logo });
    expect(run).not.toHaveBeenCalled();
    fake.paint({ startTime: 130, element: main.firstElementChild });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fake.observing()).toBe(false);

    // Later paints and the fallback don't run it again.
    fake.paint({ startTime: 400, element: main.firstElementChild });
    vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs anyway once the fallback passes when the screen reports no largest paint", () => {
    const fake = fakeObserver();
    vi.stubGlobal("PerformanceObserver", fake.FakeObserver);
    const run = vi.fn();
    afterFirstScreen(run, () => main);
    vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(fake.observing()).toBe(false);
  });

  it("never runs once cancelled", () => {
    const fake = fakeObserver();
    vi.stubGlobal("PerformanceObserver", fake.FakeObserver);
    const run = vi.fn();
    const cancel = afterFirstScreen(run, () => main);
    cancel();
    fake.paint({ startTime: 130, element: main.firstElementChild });
    vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS * 2);
    expect(run).not.toHaveBeenCalled();
    expect(fake.observing()).toBe(false);
  });

  it("without largest-paint reports, waits for the next paint and an idle moment", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const idles: IdleRequestCallback[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback) => idles.push(cb));
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    const run = vi.fn();
    afterFirstScreen(run, () => main);

    vi.advanceTimersByTime(50);
    expect(run).not.toHaveBeenCalled();
    frames.shift()!(0);
    vi.advanceTimersByTime(0);
    expect(run).not.toHaveBeenCalled();
    idles.shift()!({ didTimeout: false, timeRemaining: () => 10 });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("without largest-paint reports or an idle callback, runs on the task after the paint", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    vi.stubGlobal("requestIdleCallback", undefined);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const run = vi.fn();
    afterFirstScreen(run, () => main);
    frames.shift()!(0);
    // The task after the frame, then the one standing in for idle: well before the fallback.
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("a hidden tab (no frames) without largest-paint reports still runs at the fallback", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const run = vi.fn();
    afterFirstScreen(run, () => main);
    vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("cancelled while waiting for the paint, it never runs", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const frames: FrameRequestCallback[] = [];
    const cancelled: number[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => cancelled.push(id));
    const run = vi.fn();
    const cancel = afterFirstScreen(run, () => main);
    cancel();
    expect(cancelled).toHaveLength(1);
    vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });
});
