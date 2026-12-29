import { installViewportHeight } from "@ambros/ui-tokens";
import "./index.css";
import { recordEarlyInput } from "./lib/earlyInput";
import { startEarlyRequests } from "./lib/earlyRequests";
import { firstPaint } from "./lib/firstPaint";
import { recoverFromFailedLoad, stylesheetFailed, watchForLeaving } from "./lib/recoverLoad";

installViewportHeight({ "compact-hero": 720, "short-hero": 599 });

// This file is small and keeps the same name in every build, so it runs before a prerendered
// page shows (vite/prerenderPlugin.ts) and still loads for a page from before a deploy. The app is
// its own chunk, so running it never holds up that first paint. The shells preload the chunk: it
// downloads alongside this file, not after it.
const prerendered = document.getElementById("prerender-data") !== null;
// Brand and event details aren't prerendered: ask the API now instead of after the page's chunk and render.
startEarlyRequests(window.location.pathname);
const early = recordEarlyInput(document.getElementById("app")!);
watchForLeaving();

void (prerendered ? firstPaint() : Promise.resolve())
  .then(() => import("./start"))
  .then(({ start }) => start(early))
  .catch((error: unknown) => {
    early.stop();
    recoverFromFailedLoad(error);
  });

// A page from before a deploy can also lose its stylesheet. By `load` every one has settled.
window.addEventListener("load", () => {
  if (stylesheetFailed()) recoverFromFailedLoad(new Error("A stylesheet didn't load."));
});
