import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatPoints } from "../lib/points";
import { ConsentText } from "../components/ConsentText";
import { Footer, useOpenJoin } from "../components/Shell";
import { EMAIL_WORDING, SMS_APP_WORDING } from "../lib/consentWording";
import {
  ERROR_COPY,
  RewardsApiError,
  SMS_OPTED_OUT_PREFERENCES_COPY,
  type ConsumerSummary,
} from "../lib/rewardsApi";
import { useAppState } from "../state/AppState";

const EMAIL_FORMAT = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Channel = "email" | "sms";

/** Inline words for a refused save. A STOP on the number reads differently here than at sign-in. */
function refusalText(err: unknown): string {
  if (!(err instanceof RewardsApiError)) return ERROR_COPY.unknown;
  return err.code === "sms_opted_out" ? SMS_OPTED_OUT_PREFERENCES_COPY : ERROR_COPY[err.code];
}

/**
 * Preferences (slice N2, legal-compliance LC-22): the member's email, marketing emails and texts
 * on or off, and Close my account. Turning either on shows the full consent words first and needs
 * an explicit "Yes" tap; turning one off takes effect at once.
 */
export function PreferencesScreen() {
  const app = useAppState();
  const openJoin = useOpenJoin();
  const [closed, setClosed] = useState(false);

  if (closed) {
    return (
      <div className="wrap prefs">
        <h1 className="dh" tabIndex={-1} data-autofocus>
          Your account is closed
        </h1>
        <p className="line" data-testid="prefs-closed">
          We removed your phone number and email, and stopped all marketing texts and emails. Unused
          points have ended.
        </p>
        <Link className="btn btn-primary btn-block" to="/">
          Back to Current Guam
        </Link>
        <Footer />
      </div>
    );
  }

  if (app.restoringMember) {
    // A returning member's session is coming back: no "Sign in" meanwhile.
    return (
      <div className="wrap prefs" aria-busy="true">
        <h1 className="dh">Preferences</h1>
        <p className="line" data-testid="prefs-restoring">
          Loading your account…
        </p>
        <Footer />
      </div>
    );
  }

  if (app.session.status !== "member" || app.session.kind !== "live") {
    return (
      <div className="wrap prefs">
        <h1 className="dh">Preferences</h1>
        <p className="line" data-testid="prefs-signed-out">
          {app.isMember
            ? "This preview member has no saved preferences. Join with a real number to set them."
            : "Sign in to Current Guam Rewards to change your email, texts and account."}
        </p>
        {app.isMember ? null : (
          <button type="button" className="btn btn-primary btn-block" onClick={() => openJoin()}>
            Sign in or join
          </button>
        )}
        <Footer />
      </div>
    );
  }

  return (
    <LivePreferences
      account={app.session.account}
      onClosed={() => {
        setClosed(true);
        void app.signOut();
      }}
    />
  );
}

function LivePreferences({
  account,
  onClosed,
}: {
  account: ConsumerSummary;
  onClosed: () => void;
}) {
  const app = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  // The last answer, shown in the section it came from (so it's next to the tap on a phone).
  const [note, setNote] = useState<{ key: string; text: string; error: boolean } | null>(null);
  const [email, setEmail] = useState(account.email ?? "");
  // Which channel is showing its consent words, waiting for "Yes".
  const [asking, setAsking] = useState<Channel | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const emailOn = account.email_marketing_opt_in === true;
  const smsOn = account.sms_marketing_opt_in;

  async function save(
    key: string,
    run: () => Promise<ConsumerSummary>,
    done: string | ((saved: ConsumerSummary) => string),
  ) {
    if (busy) return;
    setBusy(key);
    setNote(null);
    try {
      const saved = await run();
      app.updateLiveAccount(saved);
      setNote({ key, text: typeof done === "string" ? done : done(saved), error: false });
      setAsking(null);
    } catch (err) {
      if (err instanceof RewardsApiError && err.status === 401) app.endSession();
      setNote({ key, text: refusalText(err), error: true });
    } finally {
      setBusy(null);
    }
  }

  function submitEmail(e: FormEvent) {
    e.preventDefault();
    const next = email.trim();
    if (next && !EMAIL_FORMAT.test(next)) {
      setNote({ key: "email", text: ERROR_COPY.invalid_email, error: true });
      return;
    }
    void save(
      "email",
      () =>
        app.rewardsApi.updatePreferences({
          email: next || null,
          // Emails stay on for a new address only with the words shown below it.
          ...(emailOn && next ? { emailConsentVersion: EMAIL_WORDING.version } : {}),
        }),
      // Only say a link went out when the server queued one (it limits how many a day).
      (saved) =>
        !next
          ? "Email removed."
          : saved.email_confirmation_queued
            ? "Email saved. We sent a link to confirm it."
            : "Email saved. Tap Send the link again to get a confirm link.",
    );
  }

  // Slice N3: "Send the link again" for an unconfirmed address (the server limits how often).
  async function resendLink() {
    if (busy) return;
    setBusy("confirm");
    setNote(null);
    try {
      const status = await app.rewardsApi.resendEmailConfirmation();
      if (status === "already_confirmed") app.updateLiveAccount(await app.rewardsApi.me());
      setNote({
        key: "confirm",
        text:
          status === "sent"
            ? "We sent a new link. It works for 48 hours."
            : "Your email is confirmed.",
        error: false,
      });
    } catch (err) {
      if (err instanceof RewardsApiError && err.status === 401) app.endSession();
      setNote({ key: "confirm", text: refusalText(err), error: true });
    } finally {
      setBusy(null);
    }
  }

  // The address form and the emails switch each show their own answer.
  const keyFor = (channel: Channel) => (channel === "email" ? "email-optin" : "sms");

  function turnOff(channel: Channel) {
    void save(
      keyFor(channel),
      () =>
        app.rewardsApi.updatePreferences(
          channel === "sms" ? { smsOptIn: false } : { emailOptIn: false },
        ),
      channel === "sms" ? "Marketing texts are off." : "Marketing emails are off.",
    );
  }

  function confirmOn(channel: Channel) {
    void save(
      keyFor(channel),
      () =>
        app.rewardsApi.updatePreferences(
          channel === "sms"
            ? { smsOptIn: true, smsConsentVersion: SMS_APP_WORDING.version }
            : { emailOptIn: true, emailConsentVersion: EMAIL_WORDING.version },
        ),
      (saved) =>
        channel === "sms"
          ? "Marketing texts are on."
          : saved.email_verified
            ? "Marketing emails are on."
            : saved.email_confirmation_queued
              ? "Marketing emails are on. We sent a link to confirm your email."
              : "Marketing emails are on. They start once you confirm your email.",
    );
  }

  async function closeAccount() {
    setConfirmClose(false);
    if (busy) return;
    setBusy("close");
    setNote(null);
    try {
      await app.rewardsApi.closeAccount();
      onClosed();
    } catch (err) {
      if (err instanceof RewardsApiError && err.status === 401) app.endSession();
      setNote({ key: "close", text: "We couldn’t close your account. Try again.", error: true });
      setBusy(null);
    }
  }

  const emailDirty = email.trim().toLowerCase() !== (account.email ?? "");
  // No phone on the account: the email is how this member signs in, so it can't be changed here,
  // and texts need a number.
  const emailOnly = account.phone_masked === null && Boolean(account.email);
  const noteFor = (key: string) =>
    note?.key === key ? (
      note.error ? (
        <p className="msg" role="alert" data-testid="prefs-error">
          {note.text}
        </p>
      ) : (
        <p className="fine" role="status" data-testid="prefs-saved">
          {note.text}
        </p>
      )
    ) : null;

  return (
    <div className="wrap prefs">
      <header>
        <p className="k">
          <Link className="linkbtn" to="/rewards">
            Rewards
          </Link>
        </p>
        <h1 className="dh" id="h-prefs" tabIndex={-1}>
          Preferences
        </h1>
        <p className="line">
          Choose what Current Guam sends you. Turning offers off here doesn’t stop sign-in codes.
        </p>
      </header>

      <section className="rs" aria-labelledby="h-pe">
        <h2 className="sh" id="h-pe">
          Email
        </h2>
        {emailOnly ? (
          <p className="fine" data-testid="prefs-email-signin">
            You sign in with <b>{account.email}</b>. To change it, contact Current Guam.
          </p>
        ) : (
          <form
            onSubmit={submitEmail}
            noValidate
            className="prefs-row"
            data-testid="prefs-email-form"
          >
            <label className="vh" htmlFor="prefs-email">
              Email address
            </label>
            <input
              id="prefs-email"
              className="receipt-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={254}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-ghost btn-sm"
              disabled={!emailDirty || busy !== null}
            >
              {busy === "email" ? "Saving…" : "Save email"}
            </button>
          </form>
        )}
        {account.email && !account.email_verified && !emailDirty ? (
          <div className="prefs-confirm" data-testid="prefs-email-unverified">
            <p className="fine">
              <b>Confirm your email:</b> tap the link we email to {account.email}.
              {emailOn
                ? " Marketing emails start once you do."
                : " Confirming doesn’t turn marketing emails on; that’s the switch below."}
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void resendLink()}
              disabled={busy !== null}
              data-testid="prefs-email-resend"
            >
              {busy === "confirm" ? "Sending…" : "Send the link again"}
            </button>
            {noteFor("confirm")}
          </div>
        ) : null}
        {noteFor("email")}
        {emailDirty && emailOn && email.trim() ? (
          <p className="fine">
            Saving moves marketing emails to the new address:{" "}
            <ConsentText wording={EMAIL_WORDING} />
          </p>
        ) : null}
      </section>

      <ChannelSection
        channel="email"
        title="Marketing emails"
        on={emailOn}
        busy={busy}
        asking={asking === "email"}
        disabledReason={
          emailDirty
            ? "Save your email above first."
            : !account.email && !emailOn
              ? "Add and save your email above to turn these on."
              : null
        }
        onAsk={() => setAsking("email")}
        onCancel={() => setAsking(null)}
        onConfirm={() => confirmOn("email")}
        onOff={() => turnOff("email")}
        wording={
          <>
            {/* The address the words mean ("the email address above"), as saved. */}
            <span className="prefs-to" data-testid="prefs-email-to">
              Emails go to <b>{account.email}</b>.
            </span>
            <ConsentText wording={EMAIL_WORDING} />
          </>
        }
        yesLabel="Yes, email me"
        note={noteFor("email-optin")}
      />

      <ChannelSection
        channel="sms"
        title="Marketing texts"
        on={smsOn}
        busy={busy}
        asking={asking === "sms"}
        disabledReason={emailOnly ? "Texts need a mobile number on your account." : null}
        onAsk={() => setAsking("sms")}
        onCancel={() => setAsking(null)}
        onConfirm={() => confirmOn("sms")}
        onOff={() => turnOff("sms")}
        wording={<ConsentText wording={SMS_APP_WORDING} phoneMasked={account.phone_masked} />}
        yesLabel="Yes, text me"
        note={noteFor("sms")}
      />

      <section className="rs" aria-labelledby="h-pc">
        <h2 className="sh" id="h-pc">
          Close my account
        </h2>
        <p className="fine">
          Closing ends your Rewards membership. Your points end, waiting pickups are cancelled, and
          we remove your phone number and email. We keep a record that you stopped marketing, so
          nothing more is sent.
        </p>
        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={() => setConfirmClose(true)}
          disabled={busy !== null}
          aria-haspopup="dialog"
          data-testid="prefs-close"
        >
          {busy === "close" ? "Closing…" : "Close my account"}
        </button>
        {noteFor("close")}
      </section>
      {confirmClose ? (
        <ConfirmDialog
          title="Close your account?"
          message={`You’ll lose your ${formatPoints(app.points)} points and any waiting pickups. This can’t be undone.`}
          confirmLabel="Close my account"
          cancelLabel="Keep my account"
          onConfirm={() => void closeAccount()}
          onCancel={() => setConfirmClose(false)}
        />
      ) : null}
      <Footer />
    </div>
  );
}

function ChannelSection({
  channel,
  title,
  on,
  busy,
  asking,
  disabledReason,
  onAsk,
  onCancel,
  onConfirm,
  onOff,
  wording,
  yesLabel,
  note,
}: {
  channel: Channel;
  title: string;
  on: boolean;
  busy: string | null;
  asking: boolean;
  disabledReason: string | null;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  onOff: () => void;
  wording: ReactNode;
  yesLabel: string;
  note: ReactNode;
}) {
  const headingId = `h-p-${channel}`;
  return (
    <section className="rs" aria-labelledby={headingId} data-testid={`prefs-${channel}`}>
      <div className="prefs-row">
        <h2 className="sh" id={headingId}>
          {title}
        </h2>
        <button
          type="button"
          className="prefs-sw"
          role="switch"
          aria-checked={on}
          aria-labelledby={headingId}
          disabled={busy !== null || disabledReason !== null}
          onClick={() => (on ? onOff() : onAsk())}
          data-testid={`prefs-${channel}-switch`}
        >
          <span className="sw" aria-hidden="true" />
          <span>
            {busy === (channel === "email" ? "email-optin" : channel)
              ? "Saving…"
              : on
                ? "On"
                : "Off"}
          </span>
        </button>
      </div>
      {disabledReason ? <p className="fine">{disabledReason}</p> : null}
      {note}
      {asking && !on && !disabledReason ? (
        <div className="prefs-ask" data-testid={`prefs-${channel}-consent`}>
          <p>{wording}</p>
          <div className="prefs-ask-b">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Not now
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onConfirm}
              disabled={busy !== null}
            >
              {yesLabel}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
