import type { CSSProperties } from "react";

/**
 * Clerk <SignIn> styled to the v4 Heritage Mosaic system. The sign-in sits inside the staff
 * auth card, so Clerk's own card chrome (border, shadow, padding, footer panel) is removed to
 * avoid a card nested in a card. Inputs are 16px (no iOS zoom) and every control is 44px tall.
 */
const V4 = {
  paper: "#F4EFE6",
  mat: "#FBF8F2",
  ink: "#1C1916",
  ink2: "#4A433C",
  red: "#E32627",
  redInk: "#B71D20",
  line: "rgba(28, 25, 22, 0.14)",
  sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
} as const;

const control: CSSProperties = {
  minHeight: "44px",
  fontSize: "16px",
  borderRadius: "6px",
};

export const STAFF_SIGN_IN_APPEARANCE = {
  variables: {
    colorPrimary: V4.red,
    colorText: V4.ink,
    colorTextSecondary: V4.ink2,
    colorBackground: V4.mat,
    colorInputBackground: "#FFFFFF",
    colorInputText: V4.ink,
    colorDanger: V4.redInk,
    fontFamily: V4.sans,
    fontSize: "16px",
    borderRadius: "6px",
  },
  elements: {
    rootBox: { width: "100%" } satisfies CSSProperties,
    cardBox: {
      width: "100%",
      maxWidth: "100%",
      boxShadow: "none",
      border: "0",
      borderRadius: "0",
      background: "transparent",
    } satisfies CSSProperties,
    card: {
      boxShadow: "none",
      border: "0",
      borderRadius: "0",
      background: "transparent",
      padding: "0",
    } satisfies CSSProperties,
    // Clerk's header carries each step's title and instructions (MFA, one-time code, backup
    // code, password reset), so it stays visible, styled in v4 type. The staff card above it
    // keeps only a kicker, so the step title is never shown twice.
    headerTitle: {
      fontFamily: '"Fraunces", Georgia, "Times New Roman", serif',
      fontWeight: 500,
      fontSize: "22px",
      lineHeight: 1.2,
      letterSpacing: "-0.01em",
      color: V4.ink,
    } satisfies CSSProperties,
    headerSubtitle: {
      fontSize: "15px",
      lineHeight: 1.5,
      color: V4.ink2,
    } satisfies CSSProperties,
    footer: { background: "transparent", boxShadow: "none" } satisfies CSSProperties,
    formFieldInput: {
      ...control,
      border: `1px solid ${V4.line}`,
      boxShadow: "none",
    } satisfies CSSProperties,
    formButtonPrimary: {
      ...control,
      fontWeight: 600,
      textTransform: "none",
      boxShadow: "none",
      backgroundColor: V4.red,
    } satisfies CSSProperties,
    socialButtonsBlockButton: {
      ...control,
      border: `1px solid ${V4.ink}`,
      boxShadow: "none",
    } satisfies CSSProperties,
    footerActionLink: {
      color: V4.redInk,
      fontWeight: 600,
      minHeight: "44px",
      display: "inline-flex",
      alignItems: "center",
    } satisfies CSSProperties,
    formFieldAction: { minHeight: "44px", display: "inline-flex", alignItems: "center" },
    identityPreviewEditButton: { minHeight: "44px", minWidth: "44px" },
    formFieldInputShowPasswordButton: {
      minHeight: "44px",
      minWidth: "44px",
      borderRadius: "6px",
    } satisfies CSSProperties,
    alternativeMethodsBlockButton: {
      ...control,
      border: `1px solid ${V4.ink}`,
      boxShadow: "none",
    } satisfies CSSProperties,
    otpCodeFieldInput: { ...control, minWidth: "40px" } satisfies CSSProperties,
  },
};

/** Page and card colors for the staff auth screens (v4 paper, mat and ink). */
export const STAFF_AUTH_COLORS = V4;
