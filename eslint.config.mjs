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
  // Admin screens use the shared kit (apps/admin/src/ui): no hand-rolled <button className=...>.
  // The files below still have raw buttons and are converted by later admin UX slices; remove
  // each one from this list when its screen moves to the kit. Never add a file to it.
  {
    files: ["apps/admin/src/components/**/*.tsx"],
    ignores: [
      "apps/admin/src/components/AdminLayout.tsx",
      "apps/admin/src/components/AuditLogsView.tsx",
      "apps/admin/src/components/AuthStateScreen.tsx",
      "apps/admin/src/components/BranchesAnnouncementsView.tsx",
      "apps/admin/src/components/BrandsView.tsx",
      "apps/admin/src/components/CareersView.tsx",
      "apps/admin/src/components/CommunityEventsView.tsx",
      "apps/admin/src/components/ContactDesksView.tsx",
      "apps/admin/src/components/HeroMosaicEditor.tsx",
      "apps/admin/src/components/HistoryMilestonesView.tsx",
      "apps/admin/src/components/InquiriesView.tsx",
      "apps/admin/src/components/LeadershipView.tsx",
      "apps/admin/src/components/PromotionsView.tsx",
      "apps/admin/src/components/RewardQrBatchesView.tsx",
      // In flight on the rewards shop branch; converted with the Current Guam screens.
      "apps/admin/src/components/RewardsShopView.tsx",
      "apps/admin/src/components/SectionOverviewView.tsx",
      "apps/admin/src/components/SiteSettingsView.tsx",
      "apps/admin/src/components/ThisWeekView.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='button'] > JSXAttribute[name.name='className']",
          message:
            "Use Button, IconButton, SegmentedControl, Toggle or another control from apps/admin/src/ui instead of a hand-styled <button>.",
        },
      ],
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
