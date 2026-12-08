import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { CURRENT_AGE_GATE_CONFIG } from "@ambros/age-gate";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { createAgeGatePlugin } from "../../scripts/vite-age-gate-plugin.mjs";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    createIndexabilityPlugin({ appName: "apps/current" }),
    createAgeGatePlugin({ config: CURRENT_AGE_GATE_CONFIG, gateIndexHtml: true }),
  ],
  server: {
    port: 5175,
  },
});
