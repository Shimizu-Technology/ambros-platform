import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { readPrerenderedHeroPhoto } from "./lib/heroPrerender";
import "./index.css";
import "./errorTracking";

// Keep the photo the build prerendered (already open-page safe) while the API loads.
const initialHeroPhoto = readPrerenderedHeroPhoto(document);

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App initialHeroPhoto={initialHeroPhoto} />
  </StrictMode>,
);
