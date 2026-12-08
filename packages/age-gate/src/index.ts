export {
  AGE_GATE_LOCKED_EVENT,
  AGE_GATE_MIN_AGE,
  AGE_GATE_PASSED_EVENT,
  AMBROS_AGE_GATE_CONFIG,
  CURRENT_AGE_GATE_CONFIG,
  DEFAULT_AGE_GATE_CONFIG,
  REMEMBER_ME_MAX_AGE_SECONDS,
  RESPONSIBILITY_URL,
  type AgeGateConfig,
  type AgeGateLink,
  type AgeGateState,
  type AgeGateStatus,
  type AgeGateTheme,
} from "./types.js";

export {
  MIN_BIRTH_YEAR,
  daysInMonth,
  evaluateDob,
  getEligibilityDate,
  getReferenceDate,
  isEligibleForMinAge,
  isLeapYear,
  splitPastedDob,
  type CalendarDate,
  type DobEvaluationResult,
  type DobValidationErrorCode,
  type EvaluateDobOptions,
} from "./dob.js";

export {
  buildAgeGateCookieHeader,
  buildClearAgeGateCookieHeader,
  clearAgeGateCookie,
  getRestrictedCookieValue,
  getVerifiedCookieValue,
  parseAgeGateCookie,
  readAgeGateCookie,
  refreshFromServerVerified,
  writeAgeGateCookie,
  type BuildCookieOptions,
  type ClearCookieOptions,
  type RefreshFromServerVerifiedOptions,
} from "./cookies.js";

export { isAgeVerified, onAgeGatePassed, type AnalyticsGuardOptions } from "./analytics-guard.js";

export { AGE_GATE_STYLES } from "./styles.js";

export { renderAgeGateMarkup, renderPreviewResetLink } from "./prerender.js";

export { getHeadInlineScript, type HeadInlineScriptOptions } from "./inline-head.js";

export {
  attachAgeGate,
  bindPreviewAgeGateReset,
  getBodyInlineScript,
  type AgeGateController,
  type AttachAgeGateOptions,
} from "./bootstrap.js";
