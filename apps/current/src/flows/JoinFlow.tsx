import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { ConsentText } from "../components/ConsentText";
import { IconCheck } from "../components/Icons";
import { DobInput } from "../components/DobInput";
import { getTurnstileSiteKey } from "../lib/config";
import { EMAIL_WORDING, SMS_SIGNUP_WORDING } from "../lib/consentWording";
import { parseDob } from "../lib/dob";
import { formatPhone, phoneComplete, phoneForApi } from "../lib/phone";
import { ERROR_COPY, RewardsApiError, type OtpSent, type SignInContact } from "../lib/rewardsApi";
import {
  removeTurnstileWidget,
  renderTurnstileWidget,
  resetTurnstileWidget,
} from "../lib/turnstile";
import { peekPendingScanCode, setPendingScanCode } from "../lib/scanCode";
import { useAppState } from "../state/AppState";
import { ItemFlow } from "./ItemFlow";

export type JoinPending =
  /** `sessionEnded`: the member's session ended mid-claim, so start on Sign in. */
  | { type: "scan"; code: string; sessionEnded?: boolean }
  | { type: "item"; itemId: string }
  /** Notify me (slice N3): `key` as AppState.requestNotify takes it; the words before and after. */
  | { type: "notify"; key: string; lead: string; done: string }
  | null;

type Step = "form" | "signin" | "otp" | "under" | "done";
/** How the member gets their code: a text to their mobile number, or an email. */
type Method = "phone" | "email";

const looksLikeEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());

/**
 * The code on screen, for local development only: compiled out of every build (preview and
 * production) and shown in `vite dev` only with VITE_SHOW_SANDBOX_OTP=true.
 */
const SHOW_SANDBOX_OTP = import.meta.env.DEV && import.meta.env.VITE_SHOW_SANDBOX_OTP === "true";

function errorMessage(error: unknown): string {
  return error instanceof RewardsApiError ? ERROR_COPY[error.code] : ERROR_COPY.unknown;
}

/**
 * One Turnstile widget per phone step. `key` is the step that shows it ("form" or "signin"), or
 * null on every other step. Each new key renders a fresh widget into that step's container and
 * starts with no token; leaving a step (or a null key) removes the widget and drops its token,
 * because a Turnstile token is single-use and the server spends it on the first request.
 */
function useTurnstile(key: "form" | "signin" | null) {
  const siteKey = getTurnstileSiteKey();
  const ref = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    setToken(null);
    if (!siteKey || !key || !ref.current) return;
    let live = true;
    const container = ref.current;
    renderTurnstileWidget(container, {
      sitekey: siteKey,
      // Ignore late callbacks from a widget that has already been replaced.
      callback: (t) => live && setToken(t),
      "expired-callback": () => live && setToken(null),
      "error-callback": () => live && setToken(null),
    })
      .then((id) => {
        if (live) widget.current = id;
        else removeTurnstileWidget(id);
      })
      .catch(() => live && setToken(null));
    return () => {
      live = false;
      removeTurnstileWidget(widget.current);
      widget.current = null;
      setToken(null);
    };
  }, [siteKey, key]);
  return {
    required: Boolean(siteKey),
    token,
    ref,
    reset: () => {
      setToken(null);
      resetTurnstileWidget(widget.current);
    },
  };
}

export function JoinFlow({
  pending,
  startAt = "form",
}: {
  pending: JoinPending;
  /** "signin" opens on the returning-member step (the header's and Rewards' Sign in). */
  startAt?: "form" | "signin";
}) {
  const { rewardsApi, setLiveMember, requestNotify, claimHeldCode } = useAppState();
  const sheet = useSheet();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const sessionEnded = pending?.type === "scan" && pending.sessionEnded === true;
  const firstStep = sessionEnded ? "signin" : startAt;
  const [step, setStep] = useState<Step>(firstStep);
  // Joined from Notify me (slice N3): the save after sign-in, so "We'll tell you" shows only once
  // it's really saved. A failure keeps the member signed in and offers another try; "ended" means
  // the session ended before it was saved, so they sign in again (which saves it).
  const [notifySave, setNotifySave] = useState<"saving" | "saved" | "failed" | "ended" | null>(
    null,
  );
  const [method, setMethod] = useState<Method>("phone");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState<[string, string, string]>(["", "", ""]);
  const [attested, setAttested] = useState(false);
  // TCPA: the marketing-text opt-in always starts unchecked.
  const [smsOptIn, setSmsOptIn] = useState(false);
  // The email: the sign-in address when joining by email, otherwise optional, with its own
  // unchecked marketing box (slice N2).
  const [email, setEmail] = useState("");
  const [emailOptIn, setEmailOptIn] = useState(false);
  /** Where the code step came from, so Change and a Turnstile-gated resend go back there. */
  const [origin, setOrigin] = useState<"form" | "signin">(firstStep);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState<OtpSent | null>(null);
  const turnstile = useTurnstile(step === "form" || step === "signin" ? step : null);

  const lead =
    pending?.type === "scan"
      ? "Join or sign in to keep the points from that scan. Joining takes about a minute."
      : pending?.type === "item"
        ? "Join to redeem. Your item will be waiting when you’re done."
        : pending?.type === "notify"
          ? pending.lead
          : "Scan codes from your 12-packs and trade points for merch and drops.";

  const byEmail = method === "email";
  const contactReady = byEmail ? looksLikeEmail(email) : phoneComplete(phone);
  const contact = (): SignInContact =>
    byEmail ? { email: email.trim() } : { phone: phoneForApi(phone) };
  const sendLabel = byEmail ? "Email me a code" : "Text me a code";

  const formReady =
    contactReady &&
    dob[0] !== "" &&
    dob[1] !== "" &&
    dob[2].length === 4 &&
    attested &&
    (!emailOptIn || email.trim() !== "") &&
    (!turnstile.required || Boolean(turnstile.token));

  async function submitSignup(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    const checked = parseDob(dob[0], dob[1], dob[2]);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setBusy(true);
    try {
      const texts = smsOptIn && !byEmail;
      const res = await rewardsApi.signup({
        birthDate: checked.iso,
        contact: contact(),
        attested,
        smsOptIn: texts,
        smsConsentVersion: texts ? SMS_SIGNUP_WORDING.version : undefined,
        email: byEmail ? undefined : email.trim() || undefined,
        emailOptIn: emailOptIn && email.trim() !== "",
        emailConsentVersion: emailOptIn ? EMAIL_WORDING.version : undefined,
        turnstileToken: turnstile.token ?? undefined,
      });
      setDob(["", "", ""]); // checked once by the server, never kept
      setSent(res);
      setOtp("");
      setOrigin("form");
      setStep("otp");
    } catch (err) {
      if (err instanceof RewardsApiError && err.code === "under_21") {
        setDob(["", "", ""]);
        // No account will be made, so a scanned code waiting for this Join is dropped.
        setPendingScanCode(null);
        setStep("under");
      } else {
        setError(errorMessage(err));
        turnstile.reset();
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitSignin(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const res = await rewardsApi.requestCode(contact(), turnstile.token ?? undefined);
      setSent(res);
      setOtp("");
      setOrigin("signin");
      setStep("otp");
    } catch (err) {
      setError(errorMessage(err));
      turnstile.reset();
    } finally {
      setBusy(false);
    }
  }

  function backToPhone(message = "") {
    setError(message);
    setOtp("");
    setStep(origin);
  }

  async function resend() {
    if (busy) return;
    // A new code needs a fresh human check when Turnstile is on, and a Join's new code needs the
    // Join form again (the API sends sign-in codes only to members who finished joining): go
    // back to the first step.
    if (turnstile.required || origin === "form") {
      backToPhone(
        origin === "signin"
          ? "Confirm the check below to get a new code."
          : turnstile.required
            ? "Enter your birth date again and confirm the check below to get a new code."
            : "Enter your birth date again to get a new code.",
      );
      return;
    }
    setError("");
    setBusy(true);
    try {
      setSent(await rewardsApi.requestCode(contact()));
      setOtp("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(e: FormEvent) {
    e.preventDefault();
    if (busy || otp.length !== 6) return;
    setError("");
    setBusy(true);
    try {
      const account = await rewardsApi.verify(contact(), otp);
      setLiveMember(account);
      // A scanned code waiting in memory is claimed straight away on the Scan tab: no extra tap.
      if (pending?.type === "scan" || (pending === null && peekPendingScanCode())) {
        if (pending?.type === "scan") setPendingScanCode(pending.code);
        sheet.close();
        navigate("/scan", { replace: pathname === "/scan" });
        return;
      }
      // Joined from an item or Notify me with a scanned code still held: claim it now, in the
      // background, so its points count (maybe toward this item). The item and notify steps
      // carry on as usual.
      if (peekPendingScanCode()) void claimHeldCode();
      if (pending?.type === "notify") saveNotify(pending.key);
      setStep("done");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function saveNotify(key: string) {
    setNotifySave("saving");
    requestNotify(key, true).then(
      (result) => setNotifySave(result === "saved" ? "saved" : "ended"),
      (err: unknown) =>
        setNotifySave(err instanceof RewardsApiError && err.status === 401 ? "ended" : "failed"),
    );
  }

  function continueAfterJoin() {
    if (pending?.type === "item") {
      sheet.replace(<ItemFlow itemId={pending.itemId} />, "Reward");
      return;
    }
    sheet.close();
  }

  if (step === "under") {
    return (
      <div data-testid="join-under-21">
        <div className="done">
          <h2>Come see us when you hit the big 2‑1.</h2>
          <p>
            Rewards are for adults 21 and older. You can still browse events and drops. We didn’t
            save your birth date.
          </p>
        </div>
        <div className="pfoot">
          <button type="button" className="btn btn-primary btn-block" onClick={sheet.close}>
            Back to browsing
          </button>
        </div>
      </div>
    );
  }

  if (step === "done" && notifySave === "ended") {
    return (
      <div data-testid="join-notify-ended">
        <div className="done">
          <h2>Sign in again.</h2>
          <p role="status">Your session ended before we could save your Notify me.</p>
        </div>
        <div className="pfoot">
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => {
              setNotifySave(null);
              setStep("signin");
            }}
            data-autofocus
          >
            Sign in
          </button>
        </div>
      </div>
    );
  }

  if (step === "done") {
    const msg =
      pending?.type !== "notify"
        ? "Scan a code from any Bud Family or Michelob Ultra 12-pack to start earning."
        : notifySave === "saved"
          ? pending.done
          : notifySave === "failed"
            ? "You’re signed in, but we couldn’t save your Notify me. Try again."
            : "Saving your Notify me…";
    return (
      <div data-testid="join-done">
        <div className="done">
          <div className="ok">
            <IconCheck />
          </div>
          <h2>You’re in.</h2>
          <p role="status" data-testid="join-done-note">
            {msg}
          </p>
        </div>
        <div className="pfoot">
          {pending?.type === "notify" && notifySave === "failed" ? (
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={() => saveNotify(pending.key)}
              data-testid="join-notify-retry"
            >
              Try again
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={continueAfterJoin}
            data-autofocus
          >
            {pending?.type === "item" ? "Back to the item" : "Done"}
          </button>
        </div>
      </div>
    );
  }

  if (step === "otp") {
    return (
      <form onSubmit={submitOtp} noValidate data-testid="join-otp">
        <div className="su">
          <p className="k">Step 2 of 2</p>
          <h2 className="p-title">Enter your code</h2>
          <p className="su-lead">
            We sent a 6-digit code to {byEmail ? email.trim() : phone}.{" "}
            <button type="button" className="linkbtn" onClick={() => backToPhone()}>
              Change
            </button>
          </p>
          {byEmail ? (
            <p className="hint" data-testid="otp-email-hint">
              It can take a minute. If it isn’t there, check your spam folder.
            </p>
          ) : null}
          <label className="vh" htmlFor="otp">
            6-digit code
          </label>
          <input
            id="otp"
            className="otp num"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="––––––"
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            data-autofocus
          />
          {/* Local dev only (SHOW_SANDBOX_OTP); compiled out of every build. */}
          {SHOW_SANDBOX_OTP && sent?.sandbox_otp ? (
            <div className="demo-otp" data-testid="sandbox-otp-banner">
              <span>
                Preview: no text is sent. Your code is <b className="num">{sent.sandbox_otp}</b>.
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setOtp(sent.sandbox_otp ?? "")}
              >
                Fill it in
              </button>
            </div>
          ) : null}
          <p className="msg" role="alert">
            {error}
          </p>
          <button type="button" className="linkbtn" onClick={() => void resend()} disabled={busy}>
            Send a new code
          </button>
        </div>
        <div className="pfoot">
          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={otp.length !== 6 || busy}
          >
            {busy ? "Checking…" : "Verify"}
          </button>
        </div>
      </form>
    );
  }

  const methodSwitch = (
    <div className="method" role="group" aria-label="Get your code by" data-testid="join-method">
      {(["phone", "email"] as const).map((m) => (
        <button
          key={m}
          type="button"
          className="method-opt"
          aria-pressed={method === m}
          onClick={() => {
            setError("");
            setMethod(m);
          }}
          data-testid={`join-method-${m}`}
        >
          {m === "phone" ? "Mobile number" : "Email"}
        </button>
      ))}
    </div>
  );

  const emailField = (
    <div className="field">
      <label htmlFor="suSignInEmail">Email</label>
      <input
        id="suSignInEmail"
        className="receipt-input"
        type="email"
        inputMode="email"
        autoComplete="email"
        maxLength={254}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        data-autofocus
      />
      <p className="hint">We’ll email you a 6-digit code.</p>
    </div>
  );

  const phoneField = (
    <div className="field">
      <label htmlFor="suPhone">Mobile number</label>
      <div className="phone">
        <span>+1</span>
        <input
          id="suPhone"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="(671) 000-0000"
          value={phone}
          onChange={(e) => setPhone(formatPhone(e.target.value))}
          data-autofocus
        />
      </div>
      <p className="hint">A Guam mobile number. We’ll text you a 6-digit code.</p>
    </div>
  );

  if (step === "signin") {
    return (
      <form onSubmit={submitSignin} noValidate data-testid="join-signin">
        <div className="su">
          <p className="k">Current Rewards</p>
          <h2 className="p-title">Sign in</h2>
          <p className="su-lead" data-testid="signin-lead">
            {sessionEnded
              ? "Your session ended. Sign in again to add the points from that scan."
              : byEmail
                ? "Already a member? We’ll email a code to the address on your account."
                : "Already a member? We’ll text a code to the number on your account."}
          </p>
          {methodSwitch}
          {byEmail ? emailField : phoneField}
          {turnstile.required ? <div ref={turnstile.ref} className="ts" /> : null}
          <p className="msg" role="alert">
            {error}
          </p>
          <button
            type="button"
            className="linkbtn"
            onClick={() => {
              setError("");
              setStep("form");
            }}
          >
            New here? Join instead
          </button>
        </div>
        <div className="pfoot">
          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={!contactReady || busy || (turnstile.required && !turnstile.token)}
          >
            {busy ? "Sending…" : sendLabel}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={submitSignup} noValidate data-testid="join-form">
      <div className="su">
        <p className="k">Current Rewards</p>
        <h2 className="p-title">Join Rewards</h2>
        <p className="su-lead">{lead}</p>
        {methodSwitch}
        {byEmail ? emailField : phoneField}
        <fieldset className="field">
          <legend>Birth date</legend>
          <DobInput value={dob} onChange={setDob} />
          <p className="hint">
            Rewards are for adults 21+. We check once and don’t keep your birth date.
          </p>
        </fieldset>
        <label className="check">
          <input
            type="checkbox"
            checked={attested}
            onChange={(e) => setAttested(e.target.checked)}
          />
          <span>
            <b>I’m 21 or older and live in Guam.</b> I don’t work for Ambros Inc., its suppliers,
            agencies or retail licensees, and no one in my household does.
          </span>
        </label>
        {/* Texts need a number, so joining by email has no texts box. */}
        {byEmail ? null : (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={smsOptIn}
                onChange={(e) => setSmsOptIn(e.target.checked)}
                data-testid="join-sms-opt-in"
              />
              <span data-testid="join-sms-wording">
                <ConsentText wording={SMS_SIGNUP_WORDING} onLeave={sheet.close} />
              </span>
            </label>
            <div className="field">
              <label htmlFor="suEmail">Email (optional)</label>
              <input
                id="suEmail"
                className="receipt-input"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={emailOptIn}
            onChange={(e) => setEmailOptIn(e.target.checked)}
            data-testid="join-email-opt-in"
          />
          <span>
            <ConsentText wording={EMAIL_WORDING} onLeave={sheet.close} />
          </span>
        </label>
        {emailOptIn && email.trim() === "" ? (
          <p className="hint" data-testid="join-email-needed">
            Add your email above to get Current Guam emails.
          </p>
        ) : null}
        {turnstile.required ? <div ref={turnstile.ref} className="ts" /> : null}
        <p className="msg" role="alert" data-testid="join-error">
          {error}
        </p>
        <button
          type="button"
          className="linkbtn"
          onClick={() => {
            setError("");
            setStep("signin");
          }}
        >
          Already a member? Sign in
        </button>
      </div>
      {/* legal-compliance §6.4, the join agreement line. */}
      <p className="pagree" data-testid="join-agreement">
        By tapping “{sendLabel},” you confirm you’re 21 or older and live in Guam, agree to the{" "}
        <Link className="linkbtn" to="/terms" onClick={sheet.close}>
          Terms
        </Link>{" "}
        and{" "}
        <Link className="linkbtn" to="/privacy" onClick={sheet.close}>
          Privacy Policy
        </Link>
        {byEmail
          ? ", and ask us to email a one-time sign-in code to this address."
          : ", and ask us to text a one-time sign-in code to this number."}
      </p>
      <div className="pfoot">
        <button type="submit" className="btn btn-primary btn-block" disabled={!formReady || busy}>
          {busy ? "Sending…" : sendLabel}
        </button>
      </div>
    </form>
  );
}
