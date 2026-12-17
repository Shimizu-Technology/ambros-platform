import "./index.css";
import { recordEarlyInput } from "./lib/earlyInput";
import { firstPaint } from "./lib/firstPaint";
import { recoverFromFailedLoad, watchForLeaving } from "./lib/recoverLoad";

// This file is small and keeps the same name in every build, so it runs before a prerendered
// page shows (vite/prerenderPlugin.ts) and still loads for a page from before a deploy. The app is
// its own chunk, so running it never holds up that first paint. The shells preload the chunk: it
// downloads alongside this file, not after it.
const prerendered = document.getElementById("prerender-data") !== null;
const early = recordEarlyInput(document.getElementById("app")!);
watchForLeaving();

void (prerendered ? firstPaint() : Promise.resolve())
  .then(() => import("./start"))
  .then(({ start }) => start(early))
  .catch(recoverFromFailedLoad);

// A page from before a deploy can also lose its stylesheet. By `load` every one has settled.
window.addEventListener("load", () => {
  const styles = document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');
  if ([...styles].some((link) => !link.sheet)) {
    recoverFromFailedLoad(new Error("A stylesheet didn't load."));
  }
});
