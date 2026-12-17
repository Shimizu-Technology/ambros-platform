import "./index.css";

/**
 * Resolves once the prerendered page is on screen. The timer covers hidden tabs, which don't
 * paint, and browsers without paint timing.
 */
function firstPaint(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 1000);
    if (!PerformanceObserver.supportedEntryTypes?.includes("paint")) return;
    new PerformanceObserver((list, observer) => {
      if (!list.getEntriesByName("first-contentful-paint").length) return;
      observer.disconnect();
      resolve();
    }).observe({ type: "paint", buffered: true });
  });
}

// The app is its own chunk, so running it never holds up the first paint of a page that is
// already in the HTML. The shells preload that chunk (vite/prerenderPlugin.ts): it downloads
// alongside this file, not after it.
const prerendered = document.getElementById("prerender-data") !== null;
void (prerendered ? firstPaint() : Promise.resolve())
  .then(() => import("./start"))
  .then(({ start }) => start());
