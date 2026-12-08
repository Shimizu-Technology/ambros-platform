import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CURRENT_AGE_GATE_CONFIG, attachAgeGate, bindPreviewAgeGateReset } from "@ambros/age-gate";
import { App } from "./App";
import "./index.css";

const controller = attachAgeGate(CURRENT_AGE_GATE_CONFIG);
if (__AGE_GATE_PREVIEW__) {
  bindPreviewAgeGateReset(controller);
}

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
