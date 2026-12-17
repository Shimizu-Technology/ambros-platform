import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "./App";
import { resolvePrerenderHeroPhoto } from "./lib/heroPrerender";
import {
  initialSettingsFrom,
  renderPrerenderData,
  resolvePrerenderSettings,
  type PrerenderData,
} from "./lib/prerenderData";
import { preloadPageFor } from "./pages";

/**
 * Build only (vite/prerenderPlugin.ts): one route's HTML as the app first draws it, before any
 * API answer, so lists show their loading state. start.tsx hydrates it, so the tree here must stay
 * the same as the one there.
 */
export async function renderPage(
  path: string,
  payload: unknown,
  options: { mediaBaseUrl: string | null | undefined; platformMode: string },
): Promise<{ html: string; data: string }> {
  const data: PrerenderData = {
    path,
    settings: resolvePrerenderSettings(path, payload),
    heroPhoto: path === "/" ? resolvePrerenderHeroPhoto(payload, options) : null,
  };
  await preloadPageFor(path);
  const html = renderToString(
    <StrictMode>
      <StaticRouter location={path}>
        <AmbrosAppRoutes
          initialSettings={initialSettingsFrom(data)}
          initialHeroPhoto={data.heroPhoto}
        />
      </StaticRouter>
    </StrictMode>,
  );
  return { html, data: renderPrerenderData(data) };
}
