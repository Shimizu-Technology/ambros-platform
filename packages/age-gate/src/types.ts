export const AGE_GATE_MIN_AGE = 21;

export const REMEMBER_ME_MAX_AGE_SECONDS = 2_592_000;

export const RESPONSIBILITY_URL = "https://www.responsibility.org/";

export const AGE_GATE_PASSED_EVENT = "ambros:age-gate-passed";

export const AGE_GATE_LOCKED_EVENT = "ambros:age-gate-locked";

export type AgeGateState = "pending" | "ok" | "restricted";

/** @deprecated Prefer AgeGateState */
export type AgeGateStatus = "pending" | "verified" | "locked";

export type AgeGateTheme = "ambros" | "current";

export interface AgeGateLink {
  label: string;
  href: string;
  external?: boolean;
}

export interface AgeGateConfig {
  appId: AgeGateTheme;
  cookieName: string;
  copyVersion: number;
  minAge: number;
  brandName: string;
  heading?: string;
  subtitle?: string;
  legalNotice?: string;
  lockoutHeading?: string;
  lockoutBody?: string;
  lockoutLinks?: AgeGateLink[];
  theme?: AgeGateTheme;
  appRootId?: string;
  isPreview?: boolean;
}

export const AMBROS_AGE_GATE_CONFIG: AgeGateConfig = {
  appId: "ambros",
  cookieName: "ambros_age",
  copyVersion: 1,
  minAge: AGE_GATE_MIN_AGE,
  brandName: "Ambros Inc.",
  heading: "Verify your age to continue",
  subtitle: "Enter your date of birth to view 21+ alcohol and tobacco content.",
  legalNotice:
    "You must be of legal drinking age (21+) to view alcohol and tobacco content. Enjoy responsibly. Do not share this content with anyone under 21.",
  lockoutHeading: "Access restricted",
  lockoutBody:
    "Sorry, you must be 21 or older to access alcohol and tobacco content. You may still visit open Ambros Inc. corporate pages.",
  lockoutLinks: [
    { label: "Ambros Inc. Homepage", href: "/" },
    { label: "Careers", href: "/careers" },
    { label: "Non-Alcoholic & Household Brands", href: "/brands" },
  ],
  theme: "ambros",
  appRootId: "app",
  isPreview: false,
};

export const CURRENT_AGE_GATE_CONFIG: AgeGateConfig = {
  appId: "current",
  cookieName: "cg_age",
  copyVersion: 1,
  minAge: AGE_GATE_MIN_AGE,
  brandName: "Current GUAM",
  heading: "Verify your age to enter",
  subtitle: "You must be 21 or older to visit Current GUAM.",
  legalNotice:
    "You must be of legal drinking age (21+) to view this site. Enjoy responsibly. Do not share this content with anyone under 21.",
  lockoutHeading: "Access restricted",
  lockoutBody: "Sorry, you must be 21 or older to access Current GUAM.",
  lockoutLinks: [
    { label: "Terms of Use", href: "/terms" },
    { label: "Privacy Policy", href: "/privacy" },
  ],
  theme: "current",
  appRootId: "app",
  isPreview: false,
};

export const DEFAULT_AGE_GATE_CONFIG: AgeGateConfig = AMBROS_AGE_GATE_CONFIG;
