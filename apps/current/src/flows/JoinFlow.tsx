import { packs as CURRENT_PACKS } from "../../../../api/config/current_packs.json";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { ConsentLinks, ConsentText } from "../components/ConsentText";
import { holdTaps } from "../components/tapShield";
import { IconCheck } from "../components/Icons";
import { DobInput, type DobPartId } from "../components/DobInput";
import { revealInSheet, useStepStartsAtTop, withItsError } from "../components/sheetScroll";
import { getTurnstileSiteKey } from "../lib/config";
import { EMAIL_WORDING, SMS_SIGNUP_WORDING } from "../lib/consentWording";
import { parseDob } from "../lib/dob";
import { formatPhone, phoneComplete, phoneForApi } from "../lib/phone";
import {
  ERROR_COPY,
  SMS_UNAVAILABLE_COPY,
  RewardsApiError,
  type OtpSent,
  type RewardsErrorCode,
  type SignInContact,
} from "../lib/rewardsApi";
import {
  forgetTurnstileScript,
  removeTurnstileWidget,
  renderTurnstileWidget,
  resetTurnstileWidget,
} from "../lib/turnstile";
import { peekPendingScanCode, setPendingScanCode } from "../lib/scanCode";
import { useAppState } from "../state/AppState";
import { guamTime } from "../lib/time";

export type JoinPending =
  /** `sessionEnded`: the member's session ended mid-claim, so start on Sign in. */
  | { type: "scan"; sessionEnded?: boolean }
  | { type: "item" }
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

function errorMessage(error: unknown, method: Method): string {
  if (!(error instanceof RewardsApiError)) return ERROR_COPY.unknown;
  // Texting is off or over budget; email codes still go out.
  if (error.code === "otp_delivery_unavailable" && method === "phone") return SMS_UNAVAILABLE_COPY;
  return ERROR_COPY[error.code];
}

const ERROR_ID = "join-error";
const CHECK_ID = "join-check";

/** The inputs an error can be about, by element id. The first one named takes focus. */
type FieldId = "suPhone" | "suSignInEmail" | "suEmail" | "suAttest" | "otp" | DobPartId;

const DOB_PARTS: readonly DobPartId[] = ["dobM", "dobD", "dobY"];
const MONTH_AND_DAY: readonly DobPartId[] = ["dobM", "dobD"];
const YEAR: readonly DobPartId[] = ["dobY"];

interface JoinError {
  /** New for every report, so the same message twice in a row is a new message. */
  id: number;
  text: string;
  /** The inputs it's about (empty when it isn't about one), or "check" for the human check. */
  about: readonly FieldId[] | "check";
  /**
   * How a screen reader hears it, once: announced (role="alert") when focus stays where it is, or
   * read out because focus moves to the field it describes, or to the message itself.
   */
  announce: boolean;
}

/** What a refusal is about; every other code is about nothing on the form. */
const ABOUT_CODE: Partial<Record<RewardsErrorCode, JoinError["about"]>> = {
  invalid_phone: ["suPhone"],
  sandbox_number_not_allowed: ["suPhone"],
  phone_country_not_supported: ["suPhone"],
  sms_opted_out: ["suPhone"],
  invalid_email: ["suSignInEmail", "suEmail"],
  invalid_sign_in_email: ["suSignInEmail", "suEmail"],
  sandbox_email_not_allowed: ["suSignInEmail", "suEmail"],
  email_required: ["suSignInEmail", "suEmail"],
  invalid_birth_date: MONTH_AND_DAY,
  attestation_required: ["suAttest"],
  turnstile_failed: "check",
  otp_invalid: ["otp"],
};

/**
 * The part of `about` that's on screen at this step. An error with none left is pinned above the
 * button, so it's never tied to a field that isn't there and lost.
 */
function onScreen(about: JoinError["about"], step: Step, method: Method): JoinError["about"] {
  if (about === "check") return step !== "otp" && getTurnstileSiteKey() ? about : [];
  const contact: FieldId = method === "email" ? "suSignInEmail" : "suPhone";
  const shown: readonly FieldId[] =
    step === "otp"
      ? ["otp"]
      : step === "signin"
        ? [contact]
        : [contact, ...DOB_PARTS, "suAttest", ...(method === "phone" ? ["suEmail" as const] : [])];
  return about.filter((id) => shown.includes(id));
}

/** The focused element, unless focus was lost (to <body>, or on a button that's now disabled). */
function heldFocus(): Element | null {
  const active = document.activeElement;
  return active && active !== document.body && !active.matches(":disabled") ? active : null;
}

/** After this long with no answer, the check counts as failed. If it passes later, it passes. */
const CHECK_TIMEOUT_MS = 15_000;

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
  /** Where the check is while there's no token. "interactive": it's waiting for the person. */
  const [phase, setPhase] = useState<"checking" | "interactive" | "failed">("checking");
  const [attempt, setAttempt] = useState(0);
  const [solvedByHand, setSolvedByHand] = useState(0);
  /** The person was asked to act since the last reset, so the next pass is theirs. */
  const asked = useRef(false);
  const restart = () => {
    asked.current = false;
    setToken(null);
    setPhase("checking");
  };
  useEffect(() => {
    restart();
    if (!siteKey || !key || !ref.current) return;
    let live = true;
    const container = ref.current;
    const fail = () => {
      if (!live) return;
      setToken(null);
      setPhase("failed");
    };
    renderTurnstileWidget(
      container,
      {
        sitekey: siteKey,
        action: key === "form" ? "signup" : "signin",
        // Ignore late callbacks from a widget that has already been replaced.
        callback: (t) => {
          if (!live) return;
          setToken(t);
          setPhase("checking");
          if (asked.current || container.contains(document.activeElement)) {
            setSolvedByHand((n) => n + 1);
          }
          asked.current = false;
        },
        "expired-callback": () => live && restart(),
        "error-callback": fail,
        "before-interactive-callback": () => {
          if (!live) return;
          asked.current = true;
          setPhase("interactive");
        },
        // Only news while it's waiting for the person: one that turns up after a failure would
        // hide that failure behind "Checking" until the timeout.
        "after-interactive-callback": () =>
          live && setPhase((now) => (now === "interactive" ? "checking" : now)),
        // Not answered in time: the button offers another try, so the widget doesn't start its own.
        "timeout-callback": fail,
        "refresh-timeout": "never",
      },
      () => live,
    )
      .then((id) => {
        // `live` can still end between drawing the widget and this.
        if (live) widget.current = id;
        else removeTurnstileWidget(id);
      })
      .catch(fail);
    return () => {
      live = false;
      removeTurnstileWidget(widget.current);
      widget.current = null;
      setToken(null);
    };
  }, [siteKey, key, attempt]);
  const timed = Boolean(siteKey && key && !token && phase === "checking");
  useEffect(() => {
    if (!timed) return;
    const id = window.setTimeout(() => {
      setPhase("failed");
      // If it's the script that hung, whoever asks next (Try again, or Join opened again) makes a
      // new request.
      forgetTurnstileScript();
    }, CHECK_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [timed, key, attempt]);
  return {
    required: Boolean(siteKey),
    token,
    phase,
    /**
     * Goes up when the person solves the check themselves (it asked them to, or focus is in the
     * widget). It often passes by itself a moment after a reset, with nobody touching it.
     */
    solvedByHand,
    ref,
    reset: () => {
      restart();
      resetTurnstileWidget(widget.current);
    },
    /** After a failure: a new widget, and the script again if that's what didn't arrive. */
    retry: () => {
      forgetTurnstileScript();
      setAttempt((n) => n + 1);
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
  const { pathname, key, state } = useLocation();
  const [joinEntry] = useState(key);
  // Even if Join opened over this very legal page, Back must reach the form.
  const legalLinkProps = { replace: false, state: { fromJoin: joinEntry } };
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
  const [error, setError] = useState<JoinError | null>(null);
  const errorCount = useRef(0);
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState<OtpSent | null>(null);
  const turnstile = useTurnstile(
    // Stops when the sheet closes: its content stays mounted until the next one opens.
    sheet.isOpen && (step === "form" || step === "signin") ? step : null,
  );

  useStepStartsAtTop(step === "done" && notifySave === "ended" ? "ended" : step);

  /** `at`: the step that will show it. */
  function report(text: string, about: JoinError["about"] = [], at: Step = step) {
    const held = heldFocus();
    const shown = onScreen(about, at, method);
    // About a field: that field takes focus unless it already has it. About nothing on the form:
    // focus stays put, or goes to the message if it was lost.
    const announce =
      held !== null && shown !== "check" && (shown.length === 0 || held.id === shown[0]);
    errorCount.current += 1;
    setError({ id: errorCount.current, text, about, announce });
  }

  function reportRefusal(err: unknown) {
    report(errorMessage(err, method), err instanceof RewardsApiError ? ABOUT_CODE[err.code] : []);
  }

  /** The person changed these fields, so an error about any of them is out of date. */
  function edited(...ids: readonly FieldId[]) {
    setError((cur) =>
      cur && cur.about !== "check" && cur.about.some((id) => ids.includes(id)) ? null : cur,
    );
  }
  useEffect(() => {
    if (turnstile.solvedByHand) setError((cur) => (cur?.about === "check" ? null : cur));
  }, [turnstile.solvedByHand]);

  const about = error ? onScreen(error.about, step, method) : [];

  // Every error is in view as soon as it's shown: the sheet scrolls to what it's about, and one
  // about nothing on the form is pinned above the button. A layout effect, so focus is settled
  // before the sheet looks for lost focus.
  useLayoutEffect(() => {
    const message = document.getElementById(ERROR_ID);
    if (!error || !message) return;
    const target = about === "check" ? CHECK_ID : about[0];
    const el = target ? document.getElementById(target) : null;
    if (!error.announce) {
      (about === "check" ? message : (el ?? message)).focus({ preventScroll: true });
    }
    const body = message.closest<HTMLElement>(".pbody");
    if (!target || !body) return;
    revealInSheet(body, about === "check" ? (el ? [message, el] : [message]) : withItsError(el!));
    // Once per error: where it goes is settled when it's shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const isAbout = (id: FieldId) => about !== "check" && about.includes(id);
  /** Marks an input invalid and ties it to the message while the error is about it. */
  const invalidProps = (id: FieldId) =>
    isAbout(id) ? { "aria-invalid": true, "aria-describedby": ERROR_ID } : {};
  const message = error ? (
    <p
      key={error.id}
      id={ERROR_ID}
      className="msg"
      role={error.announce ? "alert" : undefined}
      tabIndex={-1}
      data-testid="join-error"
    >
      {error.text}
    </p>
  ) : null;
  const messageFor = (id: FieldId) => (isAbout(id) ? message : null);
  /** An error about nothing on the form: pinned above the button. */
  const pinnedMessage = error && about.length === 0 ? <div className="pmsg">{message}</div> : null;
  const lead =
    pending?.type === "scan"
      ? "Join or sign in to keep the points from that scan."
      : pending?.type === "item"
        ? "After joining, you’ll return to this item."
        : pending?.type === "notify"
          ? pending.lead
          : "Free for Guam residents 21 and older. Join with a mobile number or an email.";

  // Match the server's Guam birthday boundary, including March 1 for leap-day birthdays.
  // This is an early hint only. Signup still gets the server's verdict.
  const now = Date.now();
  const underAge =
    step === "form" &&
    parseDob(...dob, now).ok &&
    now < guamTime(Number(dob[2]) + 21, Number(dob[0]), Number(dob[1]));
  useLayoutEffect(() => {
    if (!underAge) return;
    const year = document.getElementById("dobY");
    const body = year?.closest<HTMLElement>(".pbody");
    if (year && body) revealInSheet(body, withItsError(year));
  }, [underAge]);

  // Only a link inside this form can suspend it. Closing onto a legal page
  // underneath the sheet is still a dismissal.
  useEffect(() => {
    if (!sheet.isOpen && state?.fromJoin !== joinEntry) {
      setDob(["", "", ""]);
    }
  }, [sheet.isOpen, state, joinEntry]);

  const byEmail = method === "email";
  const contactReady = byEmail ? looksLikeEmail(email) : phoneComplete(phone);
  const contact = (): SignInContact =>
    byEmail ? { email: email.trim() } : { phone: phoneForApi(phone) };
  const sendLabel = byEmail ? "Email me a code" : "Text me a code";

  const fieldsReady =
    contactReady &&
    (step === "signin" ||
      (dob[0] !== "" &&
        dob[1] !== "" &&
        dob[2].length === 4 &&
        attested &&
        (!emailOptIn || email.trim() !== "")));

  // The human check runs by itself and can take a few seconds. Once it's the only thing left, the
  // button says so. Retry is independent of the fields and never submits the form.
  const sendRef = useRef<HTMLButtonElement>(null);
  const unchecked = turnstile.required && !turnstile.token;
  const checkFailed = unchecked && turnstile.phase === "failed";
  const checkHolds = unchecked && !checkFailed && fieldsReady && !busy;
  // Someone told to wait hears when it's done, once: until they edit the form again or send it.
  const heldUp = unchecked && fieldsReady && !busy;
  const doneIsNews = !unchecked && fieldsReady && !busy;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (heldUp) setWaited(true);
    else if (!unchecked && !doneIsNews) setWaited(false);
  }, [heldUp, unchecked, doneIsNews]);
  const holdLabel =
    turnstile.phase === "interactive" ? "Verify you’re human first" : "Checking you’re human…";
  const checkStatus = checkFailed
    ? "We couldn’t check that you’re human. Check your connection or ad blocker, then try again."
    : checkHolds
      ? holdLabel
      : waited && doneIsNews
        ? "Check done. You can get your code now."
        : "";
  const humanCheck = (
    <>
      {about === "check" ? message : null}
      {turnstile.required ? (
        <div className="ts" id={CHECK_ID} data-failed={checkFailed || undefined}>
          <div ref={turnstile.ref} />
          <div className={checkFailed ? undefined : "vh"}>
            <p role="status" className="ts-failed" data-testid="join-check-status">
              {checkStatus || " "}
            </p>
            {/* Keep this mounted so a failed check doesn't move focus back to the first field. */}
            <div hidden={!checkFailed}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  sendRef.current?.focus({ preventScroll: true });
                  if (about === "check") setError(null);
                  turnstile.retry();
                }}
              >
                Try the check again
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
  const canSend = fieldsReady && !unchecked;
  const sendButton = (
    <button
      ref={sendRef}
      type="submit"
      className="btn btn-primary btn-block"
      disabled={busy}
      // Not `disabled`: the check can turn this off while it has focus, which would drop focus out
      // of the sheet. The submit handlers do nothing until `canSend`.
      aria-disabled={!canSend || undefined}
    >
      {busy ? "Sending…" : checkHolds ? holdLabel : sendLabel}
    </button>
  );

  /** The first thing left to fill in, said as the field's own error says it; null when none is. */
  function firstMissing(): { text: string; about: readonly FieldId[] } | null {
    if (!contactReady) {
      return byEmail
        ? { text: ERROR_COPY.invalid_sign_in_email, about: ["suSignInEmail"] }
        : { text: ERROR_COPY.invalid_phone, about: ["suPhone"] };
    }
    if (step === "signin") return null;
    const blankParts = DOB_PARTS.filter((_, i) => dob[i] === "" || (i === 2 && dob[2].length < 4));
    if (blankParts.length > 0) {
      const checked = parseDob(dob[0], dob[1], dob[2]);
      return { text: checked.ok ? "" : checked.message, about: blankParts };
    }
    if (!attested) return { text: ERROR_COPY.attestation_required, about: ["suAttest"] };
    if (emailOptIn && email.trim() === "") {
      return { text: "Add your email above to get Current Guam emails.", about: ["suEmail"] };
    }
    return null;
  }

  /**
   * True when a code can be asked for. Otherwise (Enter on a form
   * that isn't filled in) points to what's left, or does nothing while the check runs.
   */
  function readyToSend() {
    if (busy) return false;
    if (!canSend) {
      const missing = fieldsReady ? null : firstMissing();
      if (missing) report(missing.text, missing.about);
      return false;
    }
    setError(null);
    return true;
  }

  async function submitSignup(e: FormEvent) {
    e.preventDefault();
    if (!readyToSend()) return;
    const checked = parseDob(dob[0], dob[1], dob[2]);
    if (!checked.ok) {
      report(
        checked.message,
        checked.reason === "not_a_date"
          ? MONTH_AND_DAY
          : checked.reason === "incomplete"
            ? DOB_PARTS
            : YEAR,
      );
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
      // The code step is for the contact the code went to, even if it was edited meanwhile.
      setPhone(phone);
      setEmail(email);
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
        reportRefusal(err);
        turnstile.reset();
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitSignin(e: FormEvent) {
    e.preventDefault();
    if (!readyToSend()) return;
    setBusy(true);
    try {
      const res = await rewardsApi.requestCode(contact(), turnstile.token ?? undefined);
      setPhone(phone);
      setEmail(email);
      setSent(res);
      setOtp("");
      setOrigin("signin");
      setStep("otp");
    } catch (err) {
      reportRefusal(err);
      turnstile.reset();
    } finally {
      setBusy(false);
    }
  }

  /** Back to the first step, saying why when there's a reason (the birth date, or the check). */
  function backToPhone(reason = "") {
    if (reason) report(reason, origin === "form" ? DOB_PARTS : "check", origin);
    else setError(null);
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
    setError(null);
    setBusy(true);
    try {
      setSent(await rewardsApi.requestCode(contact()));
      setOtp("");
    } catch (err) {
      reportRefusal(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(e: FormEvent) {
    e.preventDefault();
    if (busy || otp.length !== 6) return;
    setError(null);
    setBusy(true);
    try {
      const account = await rewardsApi.verify(contact(), otp);
      setLiveMember(account);
      // The tab owns the pending code. Never resurrect an expired or cancelled scan.
      if ((pending?.type === "scan" || pending === null) && peekPendingScanCode()) {
        if (pathname === "/scan") sheet.close();
        else navigate("/scan", { replace: true });
        return;
      }
      // Joined from an item or Notify me with a scanned code still held: claim it now, in the
      // background, so its points count (maybe toward this item). The item and notify steps
      // carry on as usual.
      if (peekPendingScanCode()) void claimHeldCode();
      if (pending?.type === "notify") saveNotify(pending.key);
      setStep("done");
    } catch (err) {
      reportRefusal(err);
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

  if (step === "under") {
    return (
      <div data-testid="join-under-21">
        <div className="done">
          {/* Takes focus, so a screen reader hears the answer rather than just "Close". */}
          <h2 tabIndex={-1} aria-describedby="join-under-21-why" data-autofocus>
            Come see us when you hit the big 2‑1.
          </h2>
          <p id="join-under-21-why">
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
        ? `Open Scan and tap “Scan with camera” to read the card inside ${CURRENT_PACKS}.`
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
            onClick={sheet.close}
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
            <button type="button" className="linkbtn" onClick={() => backToPhone()} disabled={busy}>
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
            onChange={(e) => {
              edited("otp");
              setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
            }}
            {...invalidProps("otp")}
            data-autofocus
          />
          {messageFor("otp")}
          {/* Local dev only (SHOW_SANDBOX_OTP); compiled out of every build. */}
          {SHOW_SANDBOX_OTP && sent?.sandbox_otp ? (
            <div className="demo-otp" data-testid="sandbox-otp-banner">
              <span>
                Preview: no text is sent. Your code is <b className="num">{sent.sandbox_otp}</b>.
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  edited("otp");
                  setOtp(sent.sandbox_otp ?? "");
                }}
              >
                Fill it in
              </button>
            </div>
          ) : null}
          <button type="button" className="linkbtn" onClick={() => void resend()} disabled={busy}>
            Send a new code
          </button>
        </div>
        <div className="pdock">
          {pinnedMessage}
          <div className="pfoot">
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={otp.length !== 6 || busy}
            >
              {busy ? "Checking…" : "Verify"}
            </button>
          </div>
        </div>
      </form>
    );
  }

  const methodSwitch = (
    <div role="group" aria-labelledby="join-method-q">
      <p className="method-q" id="join-method-q">
        How do you want to {step === "signin" ? "sign in" : "join"}?
      </p>
      <div className="method" data-testid="join-method">
        {(["phone", "email"] as const).map((m) => (
          <button
            key={m}
            type="button"
            className="method-opt"
            aria-pressed={method === m}
            disabled={busy}
            onClick={() => {
              setError(null);
              setMethod(m);
            }}
            data-testid={`join-method-${m}`}
          >
            {m === "phone" ? "Mobile number" : "Email"}
          </button>
        ))}
      </div>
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
        onChange={(e) => {
          edited("suSignInEmail", "suEmail");
          setEmail(e.target.value);
        }}
        {...invalidProps("suSignInEmail")}
        data-autofocus
      />
      {messageFor("suSignInEmail")}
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
          onChange={(e) => {
            edited("suPhone");
            setPhone(formatPhone(e.target.value));
          }}
          {...invalidProps("suPhone")}
          data-autofocus
        />
      </div>
      {messageFor("suPhone")}
      <p className="hint">We’ll text a 6-digit code to your +1 mobile number.</p>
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
          {humanCheck}
          <button
            type="button"
            className="linkbtn"
            disabled={busy}
            onClick={() => {
              setError(null);
              setStep("form");
            }}
          >
            New here? Join instead
          </button>
        </div>
        <div className="pdock">
          {pinnedMessage}
          <div className="pfoot">{sendButton}</div>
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
          <DobInput
            value={dob}
            onChange={(next) => {
              edited(...DOB_PARTS);
              setDob(next);
            }}
            invalid={underAge ? [...DOB_PARTS] : DOB_PARTS.filter(isAbout)}
            describedBy={underAge ? "join-age" : ERROR_ID}
          />
          {DOB_PARTS.some(isAbout) ? message : null}
          {underAge ? (
            <p id="join-age" className="msg" role="alert">
              Rewards are for adults 21 and older.
            </p>
          ) : null}
          <p className="hint">
            {underAge ? null : "Rewards are for adults 21+. "}We check once and don’t keep your
            birth date.
          </p>
        </fieldset>
        <label className="check">
          <input
            id="suAttest"
            type="checkbox"
            checked={attested}
            onChange={(e) => {
              edited("suAttest");
              setAttested(e.target.checked);
            }}
            {...invalidProps("suAttest")}
          />
          <span>
            <b>I’m 21 or older and live in Guam.</b> I don’t work for Ambros Inc., its suppliers,
            agencies or retail licensees, and no one in my household does.
          </span>
        </label>
        {messageFor("suAttest")}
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
                <b>Optional.</b> <ConsentText wording={SMS_SIGNUP_WORDING} linksBelow />
              </span>
            </label>
            <ConsentLinks
              wording={SMS_SIGNUP_WORDING}
              legalLinkProps={legalLinkProps}
              testId="join-sms-links"
            />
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
                onChange={(e) => {
                  edited("suSignInEmail", "suEmail");
                  setEmail(e.target.value);
                }}
                {...invalidProps("suEmail")}
              />
              {messageFor("suEmail")}
            </div>
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={emailOptIn}
            onChange={(e) => {
              // Unticked, the email is optional again: an error asking for one is out of date.
              if (!e.target.checked) edited("suEmail");
              setEmailOptIn(e.target.checked);
            }}
            data-testid="join-email-opt-in"
          />
          <span>
            <b>Optional.</b> <ConsentText wording={EMAIL_WORDING} linksBelow />
          </span>
        </label>
        <ConsentLinks
          wording={EMAIL_WORDING}
          legalLinkProps={legalLinkProps}
          testId="join-email-links"
        />
        {emailOptIn && email.trim() === "" ? (
          <p className="hint" data-testid="join-email-needed">
            Add your email above to get Current Guam emails.
          </p>
        ) : null}
        {humanCheck}
        <button
          type="button"
          className="linkbtn"
          disabled={busy}
          onClick={() => {
            setError(null);
            setStep("signin");
          }}
        >
          Already a member? Sign in
        </button>
      </div>
      {/* legal-compliance §6.4, the join agreement line. */}
      <p className="pagree" data-testid="join-agreement" ref={holdTaps}>
        By tapping “{sendLabel},” you confirm you’re 21 or older and live in Guam, agree to the{" "}
        <Link className="linkbtn" to="/terms" {...legalLinkProps}>
          Terms
        </Link>{" "}
        and{" "}
        <Link className="linkbtn" to="/privacy" {...legalLinkProps}>
          Privacy Policy
        </Link>
        {byEmail
          ? ", and ask us to email a one-time sign-in code to this address."
          : ", and ask us to text a one-time sign-in code to this number."}
      </p>
      <div className="pdock">
        {pinnedMessage}
        <div className="pfoot">{sendButton}</div>
      </div>
    </form>
  );
}
