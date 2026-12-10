import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createIndexabilityPlugin } from "../../scripts/vite-indexability-plugin.mjs";
import { assertCurrentMediaBase } from "./buildGuard";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig(({ mode }) => {
  assertCurrentMediaBase({ ...loadEnv(mode, APP_ROOT, ""), ...process.env }, mode);
  return {
    plugins: [
      react(),
      tailwindcss(),
      createIndexabilityPlugin({ appName: "apps/admin", forceNoIndex: true }),
    ],
    server: {
      port: 5174,
    },
  };
});
