import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/build/**",
      "**/coverage/**",
      "**/node_modules/**",
      "api/**",
      "pnpm-lock.yaml",
      "packages/age-gate/src/styles.generated.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    files: [
      "scripts/**/*.{js,mjs}",
      "packages/*/scripts/**/*.{js,mjs}",
      "**/vite.config.ts",
      "**/vitest.config.ts",
      "playwright.config.ts",
      "e2e/**/*.ts",
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.node,
    },
  },
);
