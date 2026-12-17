import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import { readPrerenderData } from "./lib/prerenderData";
import { resolveRouteMeta } from "./lib/routeMeta";
import { preloadAllPages, preloadPageFor } from "./pages";
import "./errorTracking";

/** How long the opened page has the connection to itself before the other pages are fetched. */
const PRELOAD_DELAY_MS = 4000;

export async function start() {
  const container = document.getElementById("app")!;
  const { pathname, search } = window.location;
  const prerendered = readPrerenderData(document, pathname);
  // The build renders each route without a query string. Where the query changes the page (the
  // brand and job filters), that HTML isn't what this visitor should see, so React draws it afresh.
  const matchesHtml =
    prerendered !== null &&
    (search === "" || resolveRouteMeta(pathname)?.prerender === "any-query");

  await preloadPageFor(pathname);
  const app = (
    <StrictMode>
      <App prerendered={prerendered} />
    </StrictMode>
  );
  if (matchesHtml) hydrateRoot(container, app);
  else createRoot(container).render(app);

  // Then fetch the other pages' chunks, so the next tap doesn't wait.
  window.setTimeout(() => void preloadAllPages().catch(() => {}), PRELOAD_DELAY_MS);
}
