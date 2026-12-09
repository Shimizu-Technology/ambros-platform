import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "./styles/fonts.css";
import "./styles/app.css";

// Open browsing on every route (spec v9 §4.0b): no age gate, no overlay, nothing marked inert.
// The age check happens once, at Rewards Join, on the server.
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
