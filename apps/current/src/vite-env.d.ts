/// <reference types="vite/client" />

/** "preview" or "production", replaced at build time (vite.config.ts `define`). */
declare const __PLATFORM_MODE__: string;
/** Fixture content and demo controls (vite.config.ts). Never true in a production build. */
declare const __DEMO_CONTENT__: boolean;

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_MEDIA_BASE_URL?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  /** "true" shows a sandbox phone code on screen, in `vite dev` only (JoinFlow). */
  readonly VITE_SHOW_SANDBOX_OTP?: string;
}
