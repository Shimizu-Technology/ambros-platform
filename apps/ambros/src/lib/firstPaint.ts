/**
 * Resolves once the prerendered page is on screen. The timer covers hidden tabs, which don't
 * paint.
 */
export function firstPaint(): Promise<void> {
  return new Promise((resolve) => {
    let stopWatching = () => {};
    const done = () => {
      clearTimeout(timer);
      stopWatching();
      resolve();
    };
    const timer = setTimeout(done, 1000);
    if (
      typeof PerformanceObserver === "undefined" ||
      !PerformanceObserver.supportedEntryTypes?.includes("paint")
    ) {
      // No paint timing: the task after the next frame is close enough.
      requestAnimationFrame(() => setTimeout(done, 0));
      return;
    }
    const observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName("first-contentful-paint").length) done();
    });
    stopWatching = () => observer.disconnect();
    observer.observe({ type: "paint", buffered: true });
  });
}
