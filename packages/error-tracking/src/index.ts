import * as Sentry from "@sentry/browser";
import { scrubBreadcrumb, scrubEvent } from "./scrub";

export { FILTERED, scrubBreadcrumb, scrubEvent, scrubText, scrubValue } from "./scrub";

export interface ErrorTrackingOptions {
  /** The app's Sentry DSN (VITE_SENTRY_DSN at build time). Blank: nothing starts. */
  dsn: string | undefined;
  /** "ambros", "current" or "admin", sent as a tag. */
  app: string;
  /** "preview" or "production". */
  environment: string;
  release?: string;
  /** Tests only: replaces the network transport. */
  transport?: Sentry.BrowserOptions["transport"];
}

/**
 * Starts Sentry for one web app (D-24): errors only (no tracing, replay or feedback), no personal
 * data collected by the SDK, and every event and breadcrumb scrubbed before it's sent. Each app
 * loads this with a dynamic import only when its build has a DSN (src/errorTracking.ts), so a build
 * without one carries none of it.
 */
export function initErrorTracking({
  dsn,
  app,
  environment,
  release,
  transport,
}: ErrorTrackingOptions) {
  const trimmed = dsn?.trim();
  if (!trimmed) return false;
  Sentry.init({
    dsn: trimmed,
    environment,
    release,
    initialScope: { tags: { app } },
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    // No DOM (ui.click, ui.input) breadcrumbs: they record an element's aria-label and title,
    // which in the admin can be a customer's or staff member's name or an upload's file name.
    integrations: (defaults) => [
      ...defaults.filter((integration) => integration.name !== "Breadcrumbs"),
      Sentry.breadcrumbsIntegration({ dom: false }),
    ],
    tracesSampleRate: 0,
    maxBreadcrumbs: 30,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    ...(transport ? { transport } : {}),
  });
  return true;
}
