import type { ReactNode } from "react";
import { AlertTriangle, Lock, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { STAFF_AUTH_COLORS } from "../lib/clerkAppearance";

export type AuthScreenKind =
  | "unconfigured"
  | "signed_out"
  | "access_denied"
  | "mfa_required"
  | "invalid_session"
  | "unavailable"
  | "loading";

interface AuthStateScreenProps {
  kind: AuthScreenKind;
  code?: string;
  message?: string;
  userEmail?: string | null;
  onOpenMfaSetup?: () => void;
  onRetry?: () => void;
  onSignOut?: () => void;
  signInSlot?: ReactNode;
}

export function AuthStateScreen({
  kind,
  code,
  message,
  userEmail,
  onOpenMfaSetup,
  onRetry,
  onSignOut,
  signInSlot,
}: AuthStateScreenProps) {
  if (kind === "loading") {
    return (
      <main
        className="min-h-svh flex items-center justify-center px-4 py-12"
        style={{ backgroundColor: STAFF_AUTH_COLORS.paper, color: STAFF_AUTH_COLORS.ink }}
      >
        <div
          className="w-full max-w-md rounded-[10px] border p-8 text-center space-y-4"
          style={{
            backgroundColor: STAFF_AUTH_COLORS.mat,
            borderColor: STAFF_AUTH_COLORS.line,
          }}
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100">
            <ShieldCheck
              className="h-6 w-6 motion-safe:animate-pulse"
              style={{ color: "var(--ambros-crimson)" }}
              aria-hidden="true"
            />
          </div>
          <div className="space-y-1">
            <p
              className="text-xs font-semibold uppercase tracking-[0.18em]"
              style={{ color: "var(--ambros-crimson)" }}
            >
              Ambros Staff Admin
            </p>
            <h1 className="text-lg font-semibold">Verifying staff access</h1>
            <p className="text-sm text-neutral-600">
              Checking your staff permissions and security status.
            </p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      className="min-h-svh flex items-center justify-center px-4 py-12"
      style={{ backgroundColor: STAFF_AUTH_COLORS.paper, color: STAFF_AUTH_COLORS.ink }}
    >
      <div
        className="w-full max-w-lg rounded-[10px] border p-6 sm:p-8 space-y-6"
        style={{
          backgroundColor: STAFF_AUTH_COLORS.mat,
          borderColor: STAFF_AUTH_COLORS.line,
        }}
      >
        <header
          className="space-y-2 border-b pb-5"
          style={{ borderColor: "var(--ambros-hairline)" }}
        >
          <p
            className="text-xs font-semibold uppercase tracking-[0.2em]"
            style={{ color: "var(--ambros-crimson)" }}
          >
            Ambros Platform · Staff Admin
          </p>
          {kind === "unconfigured" && (
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight">
                  Admin authentication is not configured
                </h1>
                <p className="text-sm text-neutral-600">
                  Set{" "}
                  <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs">
                    VITE_CLERK_PUBLISHABLE_KEY
                  </code>{" "}
                  for the dedicated Ambros Staff Clerk application to enable sign-in.
                </p>
              </div>
            </div>
          )}

          {kind === "signed_out" && (
            <div className="flex items-start gap-3">
              <Lock
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                {/* Not a heading: the Clerk step below carries the page title (Sign in, Verify,
                    Reset password), so the title is never shown twice. */}
                <p className="m-0 text-base font-semibold">Staff Sign In</p>
                <p className="text-sm text-neutral-600">
                  Invite-only portal for authorized Ambros Inc. and Current Guam staff.
                </p>
              </div>
            </div>
          )}

          {kind === "access_denied" && (
            <div className="flex items-start gap-3">
              <ShieldAlert
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight">Access Denied</h1>
                <p className="text-sm text-neutral-600">
                  {code === "staff_deactivated"
                    ? "Your staff account has been deactivated. Contact a Super Admin if this is unexpected."
                    : message ||
                      "Your signed-in account does not have an active Ambros Staff invitation."}
                </p>
              </div>
            </div>
          )}

          {kind === "mfa_required" && (
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight">MFA Required</h1>
                <p className="text-sm text-neutral-600">
                  {message ||
                    "Multi-factor authentication is required for Super Admin and HR Manager accounts before protected data can load."}
                </p>
              </div>
            </div>
          )}

          {kind === "invalid_session" && (
            <div className="flex items-start gap-3">
              <Lock
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight">Invalid or Expired Session</h1>
                <p className="text-sm text-neutral-600">
                  {message ||
                    "Your staff authentication session is invalid or has expired. Retry verification or sign out and sign back in."}
                </p>
              </div>
            </div>
          )}

          {kind === "unavailable" && (
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight">Admin Session Unavailable</h1>
                <p className="text-sm text-neutral-600">
                  {message ||
                    "We could not verify your staff session with the API right now. Try again or sign out and back in."}
                </p>
              </div>
            </div>
          )}
        </header>

        {kind === "signed_out" && (
          <div className="w-full" data-testid="staff-sign-in-slot">
            {signInSlot ?? (
              <p className="text-sm text-neutral-600">
                Sign in with your invited staff account to continue.
              </p>
            )}
          </div>
        )}

        {kind === "mfa_required" && (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-700 space-y-2">
            <p className="font-medium text-neutral-900">How to complete verification:</p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                Enable an authenticator app (TOTP) or passkey in your Clerk account security
                settings.
              </li>
              <li>
                Sign out and sign back in using your second factor, or refresh this session once
                verified.
              </li>
            </ol>
          </div>
        )}

        {userEmail && kind !== "signed_out" && kind !== "unconfigured" && (
          <p className="text-xs text-neutral-500">
            Signed in as <span className="font-medium text-neutral-800">{userEmail}</span>
          </p>
        )}

        {(kind === "access_denied" ||
          kind === "mfa_required" ||
          kind === "invalid_session" ||
          kind === "unavailable") && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {kind === "mfa_required" && onOpenMfaSetup && (
              <button
                type="button"
                onClick={onOpenMfaSetup}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97]"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Set up MFA in Clerk
              </button>
            )}
            {(kind === "mfa_required" || kind === "invalid_session" || kind === "unavailable") &&
              onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className={
                    kind === "mfa_required" && onOpenMfaSetup
                      ? "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 transition-transform duration-150 active:scale-[0.97]"
                      : "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97]"
                  }
                  style={
                    kind === "mfa_required" && onOpenMfaSetup
                      ? undefined
                      : { backgroundColor: "var(--ambros-crimson)" }
                  }
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {kind === "mfa_required" ? "Re-check MFA status" : "Retry"}
                </button>
              )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 transition-transform duration-150 active:scale-[0.97]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
