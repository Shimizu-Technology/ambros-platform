import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";

export default defineConfig({
  plugins: [react(), tailwindcss(), createIndexabilityPlugin({ appName: "apps/current" })],
  server: {
    port: 5175,
  },
});
