import "./index.css";

/**
 * Resolves once the browser has painted the prerendered page. A hidden tab gets no frames, so a
 * timer covers it.
 */
function firstPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
    setTimeout(resolve, 1000);
  });
}

// The app is its own chunk, so running it never holds up the first paint of a page that is
// already in the HTML. The shells preload that chunk (vite/prerenderPlugin.ts): it downloads
// alongside this file, not after it.
const prerendered = document.getElementById("prerender-data") !== null;
void (prerendered ? firstPaint() : Promise.resolve())
  .then(() => import("./start"))
  .then(({ start }) => start());
