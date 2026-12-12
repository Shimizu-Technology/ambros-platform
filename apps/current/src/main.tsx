import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { captureScanCodeFromUrl } from "./lib/scanCode";
import "@ambros/current-cards/fonts.css";
import "./styles/app.css";
import "./errorTracking";

// First thing: take a printed-QR code out of the URL (`/scan#code=` or `/s/:code`) and strip it.
captureScanCodeFromUrl();

// Open browsing on every route (spec v9 §4.0b): no age gate, no overlay, nothing marked inert.
// The age check happens once, at Rewards Join, on the server.
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
