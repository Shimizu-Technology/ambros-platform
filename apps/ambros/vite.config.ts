import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { AMBROS_AGE_GATE_CONFIG } from "@ambros/age-gate";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createAgeGatePlugin } from "../../scripts/vite-age-gate-plugin.mjs";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    createIndexabilityPlugin({ appName: "apps/ambros" }),
    createAgeGatePlugin({
      config: AMBROS_AGE_GATE_CONFIG,
      gateIndexHtml: false,
      cspExtraSources: {
        "script-src": ["https://challenges.cloudflare.com"],
        "frame-src": ["'self'", "https://challenges.cloudflare.com"],
        "connect-src": ["https://challenges.cloudflare.com"],
      },
    }),
  ],
  server: {
    port: 5173,
  },
});
