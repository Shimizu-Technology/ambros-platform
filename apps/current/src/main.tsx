import { installViewportHeight } from "@ambros/ui-tokens";
import { startPromotions } from "./data/promotions";
import { captureScanCodeFromUrl } from "./lib/scanCode";
import "@ambros/current-cards/fonts.css";
import "./styles/app.css";
import "./errorTracking";

installViewportHeight({ "short-merch": 740 });

// First thing: take a printed-QR code out of the URL (`/scan#code=` or `/s/:code`) and strip it.
captureScanCodeFromUrl();

// This file is small, so it runs while React and the screens (startApp.tsx) are still downloading:
// a phone then gets the promotion and its photo alongside them, not after. The HTML preloads
// startApp's file (vite.config.ts), so splitting it off costs no extra wait.
startPromotions(window.location.pathname);
void import("./startApp");
