/// <reference types="vite/client" />

declare const __PLATFORM_MODE__: string | undefined;

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_MEDIA_BASE_URL?: string;
  readonly VITE_PLATFORM_MODE?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
