import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import type { EarlyInput } from "./lib/earlyInput";
import { readPrerenderData } from "./lib/prerenderData";
import { preloadAllPages, preloadPageFor } from "./pages";
import "./errorTracking";

/** How long the opened page has the connection to itself before the other pages are fetched. */
const PRELOAD_DELAY_MS = 4000;

export async function start(early: EarlyInput) {
  const container = document.getElementById("app")!;
  const { pathname } = window.location;
  const prerendered = readPrerenderData(document, pathname);

  await preloadPageFor(pathname);
  const app = (
    <StrictMode>
      <App prerendered={prerendered} onReady={() => early.replay(flushSync)} />
    </StrictMode>
  );
  if (prerendered) hydrateRoot(container, app);
  else createRoot(container).render(app);

  // Then fetch the other pages' chunks, so the next tap doesn't wait.
  window.setTimeout(() => void preloadAllPages().catch(() => {}), PRELOAD_DELAY_MS);
}
