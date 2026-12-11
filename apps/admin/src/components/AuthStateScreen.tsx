import type { ReactNode } from "react";
import { AlertTriangle, Lock, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { STAFF_AUTH_COLORS } from "../lib/clerkAppearance";
import { Button } from "../ui";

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
  userEmail?: string | null;
  onOpenMfaSetup?: () => void;
  onRetry?: () => void;
  onSignOut?: () => void;
  signInSlot?: ReactNode;
}

// Server messages that already read as plain words, by code. Anything else (a raw verifier
// reason, a vendor error) gets the screen's own sentence instead (slice SI1).
const UNAVAILABLE_BY_CODE: Record<string, string> = {
  api_unreachable: "You seem to be offline. Check your internet connection, then tap Try again.",
  staff_auth_unavailable: "We can't check sign-ins right now. Try again in a minute.",
  rate_limited: "Too many sign-in tries from this connection. Wait a few minutes, then try again.",
};

/** One gate screen's words: a title, the sentence under it and any extra lines. */
function wordsFor(
  kind: AuthScreenKind,
  code: string | undefined,
  userEmail: string | null | undefined,
): { title: string; body: ReactNode } {
  switch (kind) {
    case "unconfigured":
      return {
        title: "Staff sign-in isn't set up on this site yet",
        body: (
          <>
            Ask the person who looks after this website to finish setting it up. (For them: set{" "}
            <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs">
              VITE_CLERK_PUBLISHABLE_KEY
            </code>
            .)
          </>
        ),
      };
    case "access_denied":
      if (code === "staff_deactivated") {
        return {
          title: "Your staff access is turned off",
          body: "An Owner turned off your access to the staff admin. If you think that's a mistake, ask an Owner.",
        };
      }
      return {
        title: "This email isn't on the staff list",
        body: userEmail ? (
          <>
            You&apos;re signed in as{" "}
            <strong className="break-all text-neutral-900">{userEmail}</strong>. Your invite was
            sent to a different address. Sign out, then sign in with the email your invite came to.
            If you haven&apos;t been invited yet, ask an Owner.
          </>
        ) : (
          "Sign out, then sign in with the email your invite came to. If you haven't been invited yet, ask an Owner."
        ),
      };
    case "mfa_required":
      return {
        title: "Set up two-step sign-in",
        body: "An Owner has turned on two-step sign-in for Owners and for staff who can see private records, such as HR (job applicants), member lookups, the legal pages or the activity log. It takes about two minutes.",
      };
    case "invalid_session":
      return {
        title: "Your sign-in has ended",
        body: "Sign in again to keep going.",
      };
    case "unavailable":
      return {
        title: "We can't open the staff admin right now",
        body:
          (code && UNAVAILABLE_BY_CODE[code]) ||
          "Something went wrong on our side. Wait a minute, then tap Try again.",
      };
    default:
      return { title: "", body: null };
  }
}

const ICONS: Partial<Record<AuthScreenKind, typeof Lock>> = {
  unconfigured: AlertTriangle,
  access_denied: ShieldAlert,
  mfa_required: ShieldCheck,
  invalid_session: Lock,
  unavailable: AlertTriangle,
};

export function AuthStateScreen({
  kind,
  code,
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
              Ambros staff admin
            </p>
            <h1 className="text-lg font-semibold">Checking your sign-in</h1>
            <p className="text-sm text-neutral-600">This takes a few seconds.</p>
          </div>
        </div>
      </main>
    );
  }

  const { title, body } = wordsFor(kind, code, userEmail);
  const Icon = ICONS[kind];
  const mfaSetup = kind === "mfa_required" && onOpenMfaSetup;
  // Signing out is the way back in after a sign-in ends, so it leads there.
  const signOutFirst = kind === "access_denied" || kind === "invalid_session";
  // The wrong-email message already names the address, so it isn't printed twice.
  const emailInMessage = kind === "access_denied" && code !== "staff_deactivated";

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
            Ambros staff admin
          </p>

          {kind === "signed_out" ? (
            <div className="flex items-start gap-3">
              <Lock
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: "var(--ambros-crimson)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                {/* Not a heading: the Clerk step below carries the page title (Sign in, Verify,
                    Reset password), so the title is never shown twice. */}
                <p className="m-0 text-base font-semibold">Staff sign in</p>
                <p className="text-sm text-neutral-600">
                  For Ambros and Current Guam staff. Use the email address your invite was sent to.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3">
              {Icon && (
                <Icon
                  className="mt-0.5 h-5 w-5 shrink-0"
                  style={{ color: "var(--ambros-crimson)" }}
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 space-y-1">
                <h1 className="text-xl font-bold tracking-tight">{title}</h1>
                <p className="text-[15px] text-neutral-700" data-testid="auth-state-message">
                  {body}
                </p>
              </div>
            </div>
          )}
        </header>

        {kind === "signed_out" && (
          <div className="w-full" data-testid="staff-sign-in-slot">
            {signInSlot ?? (
              <p className="text-sm text-neutral-600">
                Sign in with the email address your invite was sent to.
              </p>
            )}
          </div>
        )}

        {kind === "mfa_required" && (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-[15px] text-neutral-700 space-y-2">
            <p className="font-semibold text-neutral-900">How to set it up</p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Tap Set up two-step sign-in below.</li>
              <li>
                Choose Authenticator app, then scan the code with an app such as Google
                Authenticator on your phone.
              </li>
              <li>
                Come back here and tap I&apos;ve set it up. If this screen shows again, sign out and
                sign back in with the code from the app.
              </li>
            </ol>
          </div>
        )}

        {userEmail && kind !== "signed_out" && kind !== "unconfigured" && !emailInMessage && (
          <p className="text-sm text-neutral-600" data-testid="auth-state-email">
            Signed in as <span className="break-all font-medium text-neutral-800">{userEmail}</span>
          </p>
        )}

        {(kind === "access_denied" ||
          kind === "mfa_required" ||
          kind === "invalid_session" ||
          kind === "unavailable") && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {mfaSetup && (
              <Button
                variant="primary"
                onClick={onOpenMfaSetup}
                icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              >
                Set up two-step sign-in
              </Button>
            )}
            {signOutFirst && onSignOut && (
              <Button
                variant="primary"
                onClick={onSignOut}
                icon={<LogOut className="h-4 w-4" aria-hidden="true" />}
              >
                {kind === "invalid_session" ? "Sign in again" : "Sign out"}
              </Button>
            )}
            {kind !== "access_denied" && onRetry && (
              <Button
                variant={mfaSetup || signOutFirst ? "secondary" : "primary"}
                onClick={onRetry}
                icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              >
                {kind === "mfa_required" ? "I've set it up" : "Try again"}
              </Button>
            )}
            {!signOutFirst && onSignOut && (
              <Button onClick={onSignOut} icon={<LogOut className="h-4 w-4" aria-hidden="true" />}>
                Sign out
              </Button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
