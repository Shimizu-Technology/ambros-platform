import { fullPacks as CURRENT_PACKS } from "../../../../api/config/current_packs.json";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { useOpenJoin } from "../components/Shell";
import { formatPoints } from "../lib/points";
import { useSheet } from "../components/Sheet";
import { Burst } from "../components/Burst";
import { ItemPhoto } from "../components/Media";
import { loadLegalPages } from "../data/legal";
import { contactCurrentGuam, useMemberSupport } from "../lib/memberSupport";
import { demoClaimCode, TYPED_CODE_MAX_LENGTH } from "../data/claims";
import type { ClaimFailure, RewardItem } from "../data/types";
import { mediaUrl } from "../lib/config";
import { prefersReducedMotion, tapHaptic } from "../lib/motion";
import { pickupWhereLine } from "../lib/pickup";
import { Packs } from "../components/Packs";
import {
  acceptScannedValue,
  startQrCamera,
  type CameraFailure,
  type QrCamera,
} from "../lib/qrScan";
import { crossedRung, goalCopy, nextRung, packsTo, progressTo } from "../lib/ladder";
import { bareLegacyCode, legacyPayload } from "../lib/legacyCode";
import {
  onPendingScanChange,
  peekPendingScanCode,
  setPendingScanCode,
  takePendingScanCode,
} from "../lib/scanCode";
import { dropWhenLong } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";

type Result =
  | {
      kind: "ok";
      /** Kept only outside production, for the "scan the same code again" demo button. */
      code?: string;
      points: number;
      before: number;
      balance: number;
      goal: RewardItem | null;
      crossed: RewardItem | null;
      first: boolean;
    }
  | { kind: "replayed" }
  | { kind: "fail"; reason: Exclude<ClaimFailure, "signed_out" | "stale"> };

const FAILURE_COPY: Record<Exclude<ClaimFailure, "signed_out" | "stale">, [string, string]> = {
  format: [
    "Check the code",
    "It’s the letters and numbers printed on the code card inside your 12-pack.",
  ],
  rewards_closed: ["Rewards isn't open yet.", "Keep your code and try again later."],
  legacy_unavailable: ["We’re moving Rewards", "We couldn’t find this code yet. Try again soon."],
  not_found: ["Code not recognized", "Check it and try again."],
  claimed_by_other: ["Already claimed", "This code has already been used. Each code counts once."],
  expired: ["This code has expired", "Codes stop working after their end date."],
  void: ["This code is no longer valid", "This batch has been withdrawn. Try a different card."],
  rate_limited: ["Too many tries", "Wait a few minutes, then try again."],
  network: ["We couldn’t reach Rewards", "Check your connection and try again."],
};

function MigrationHelp() {
  const support = useMemberSupport();
  useEffect(() => {
    void loadLegalPages();
  }, []);
  return <p>{contactCurrentGuam(support)} if you need help.</p>;
}

type CameraState = "off" | "starting" | "on" | CameraFailure;

/** Calm words for a camera that can't run; typing the printed code is always available. */
const CAMERA_FAILURE_COPY: Record<CameraFailure, string> = {
  denied:
    "Camera access is off. In iPhone Safari, open the page menu → Website Settings → Camera. In Android Chrome, tap the icon by the address → Permissions → Camera. Choose Allow.",
  no_camera: "We couldn’t find a camera on this device.",
  unsupported: "This browser can’t use the camera here.",
  failed: "The camera didn’t start.",
};

/** How long "That’s not a Current Guam code" stays after the last foreign QR is seen (ms). */
const NOT_OURS_MS = 2500;

/** When the "+10" count-up lands (ms); the burst, the tap and the bar all key off it. */
const SCAN_LAND_MS = 480;

/** Eases a number from `from` to `to`, writing straight to the element (no re-render per frame). */
function countUp(
  el: HTMLElement | null,
  from: number,
  to: number,
  ms: number,
  prefix: string,
  frames: number[],
) {
  if (!el) return;
  const t0 = performance.now();
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / ms);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = `${prefix}${formatPoints(Math.round(from + (to - from) * eased))}`;
    if (p < 1) frames.push(requestAnimationFrame(step));
  };
  frames.push(requestAnimationFrame(step));
}

function CodeSheet({
  onCode,
  accepts,
}: {
  onCode: (code: string) => void;
  accepts: (code: string) => boolean;
}) {
  const sheet = useSheet();
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!accepts(value)) {
      setMsg(
        "Check the 28 letters and numbers on your card, or enter an older code exactly as printed.",
      );
      return;
    }
    const code = bareLegacyCode(value.trim()) ?? value;
    // Don't leave the code sitting in the closed sheet's field.
    setValue("");
    sheet.close();
    onCode(code);
  };
  return (
    <form onSubmit={submit} noValidate data-testid="code-sheet">
      <div className="p-in">
        <p className="k">Scan</p>
        <h2 className="p-title">Type the code</h2>
        <p className="p-text">
          Enter the 28 letters and numbers printed on the code card inside your 12-pack. For older
          codes, match the capital and lowercase letters on the card.
        </p>
        <label className="vh" htmlFor="codeIn">
          12-pack code
        </label>
        <textarea
          id="codeIn"
          className="codein"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          rows={2}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          maxLength={TYPED_CODE_MAX_LENGTH}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setMsg("");
          }}
          data-autofocus
        />
        <p className="msg" role="alert">
          {msg}
        </p>
      </div>
      <div className="pfoot">
        <button className="btn btn-primary btn-block" type="submit">
          Add my points
        </button>
      </div>
    </form>
  );
}

/** The printed-QR route sends no referrer (PR #54 contract); netlify.toml sets the header too. */
function useNoReferrer() {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

export function ScanScreen() {
  const app = useAppState();
  const { rungs, dropLeadId, hero } = useDrop();
  const sheet = useSheet();
  const openJoin = useOpenJoin();
  const location = useLocation();
  const [result, setResult] = useState<Result | null>(null);
  const [scans, setScans] = useState(0);
  const [busy, setBusy] = useState(false);
  // The ref guards re-entry between renders (a held code arriving mid-claim waits its turn).
  const busyRef = useRef(false);
  // Codes kept while the stored session comes back: each one re-runs the claim effect below.
  const [codesKept, setCodesKept] = useState(0);
  /** A visitor can cancel a held scan before joining. */
  const [held, setHeld] = useState<string | null>(null);
  const prompted = useRef(false);
  const pointsRef = useRef(app.points);
  pointsRef.current = app.points;
  const plusRef = useRef<HTMLSpanElement | null>(null);
  const balRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLElement | null>(null);
  const [sayIn, setSayIn] = useState(true);
  const resultActionRef = useRef<HTMLButtonElement | null>(null);
  const [camera, setCamera] = useState<CameraState>("off");
  const [notOurs, setNotOurs] = useState(false);
  const cameraRef = useRef<QrCamera | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const notOursTimer = useRef<number | undefined>(undefined);
  /** Read by the camera's callback, which outlives the render it was made in. */
  const sheetOpenRef = useRef(sheet.isOpen);
  sheetOpenRef.current = sheet.isOpen;
  /** Bumped when the camera reads a code, so the pending-code effect below picks it up. */
  const [cameraReads, setCameraReads] = useState(0);
  useNoReferrer();

  const stopCamera = useCallback(() => {
    cameraRef.current?.stop();
    cameraRef.current = null;
    clearTimeout(notOursTimer.current);
    setNotOurs(false);
    setCamera((c) => (c === "starting" || c === "on" ? "off" : c));
  }, []);

  /** Runs from the tap: the camera is never asked for before it. */
  function startCamera() {
    cameraRef.current?.stop();
    setNotOurs(false);
    setCamera("starting");
    cameraRef.current = startQrCamera({
      getVideo: () => videoRef.current,
      onStarted: () => setCamera("on"),
      onFailure: (failure) => {
        cameraRef.current = null;
        setCamera(failure);
      },
      onValue: (value) => {
        const code = acceptScannedValue(value);
        if (!code) {
          setNotOurs(true);
          clearTimeout(notOursTimer.current);
          notOursTimer.current = window.setTimeout(() => setNotOurs(false), NOT_OURS_MS);
          return false;
        }
        // The camera stops itself on `true`; the code joins the printed-QR route's path.
        cameraRef.current = null;
        if (sheetOpenRef.current) {
          // Join or sign-in is open for a code already held: a later read never replaces it.
          stopCamera();
          return true;
        }
        clearTimeout(notOursTimer.current);
        setNotOurs(false);
        setCamera("off");
        tapHaptic();
        setPendingScanCode(code);
        setCameraReads((n) => n + 1);
        return true;
      },
    });
  }

  // No background camera: stop when the page is hidden and when the member leaves the tab.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stopCamera();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      cameraRef.current?.stop();
      cameraRef.current = null;
      clearTimeout(notOursTimer.current);
    };
  }, [stopCamera]);

  // Any sheet (Join, sign-in, Type the code) covers the preview, so the camera stops under it.
  useEffect(() => {
    if (sheet.isOpen) stopCamera();
  }, [sheet.isOpen, stopCamera]);

  // A result (from any route) takes the screen, so the camera has no reason to run under it.
  useEffect(() => {
    if (result) stopCamera();
  }, [result, stopCamera]);

  /** A visitor can join or sign in before the pending scan expires. */
  function holdForJoin(code: string, sessionEnded = false) {
    setPendingScanCode(code);
    setHeld(code);
    prompted.current = true;
    openJoin({ type: "scan", sessionEnded });
  }

  async function doScan(code: string) {
    if (!app.isMember && app.restoring) {
      // The stored session is still coming back: keep the code, and the effect below claims it
      // for the member (or asks a visitor to Join) once the restore settles.
      setPendingScanCode(code);
      setCodesKept((n) => n + 1);
      return;
    }
    if (!app.isMember) {
      holdForJoin(code);
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const ticket = app.startClaim();
    try {
      const res = await app.scanClient.claim(code);
      // Another member signed in (or this one signed out) while the claim was out: its answer
      // must not touch the new session's balance or end it.
      if (!app.claimIsCurrent(ticket)) return;
      if (!res.ok) {
        // `stale` only comes back for a session that's gone, and this claim's session is still
        // current (checked above), so don't drop the scan: show a network error to retry.
        if (res.reason === "stale") {
          setResult({ kind: "fail", reason: "network" });
          return;
        }
        if (res.reason === "signed_out") {
          app.endSession();
          holdForJoin(code, true);
        } else setResult({ kind: "fail", reason: res.reason });
        return;
      }
      if (res.replayed) {
        if (res.balance !== null) app.setClaimBalance(ticket, res.balance);
        setResult({ kind: "replayed" });
        return;
      }
      // The live claim returns the new balance; the count-up runs from the points it earned.
      const balance = res.balance ?? pointsRef.current + res.points;
      const before = Math.max(0, balance - res.points);
      const first = before === 0 && res.points > 0;
      app.setClaimBalance(ticket, balance);
      // The copy starts hidden so it can react after the count-up (at once under reduced motion).
      setSayIn(prefersReducedMotion());
      setResult({
        kind: "ok",
        code: __DEMO_CONTENT__ ? code : undefined,
        points: res.points,
        before,
        balance,
        goal: nextRung(balance, rungs),
        crossed: crossedRung(before, balance, rungs),
        first,
      });
      setScans((n) => n + 1);
    } catch {
      setResult({ kind: "fail", reason: "network" });
    } finally {
      app.finishClaim(ticket);
      busyRef.current = false;
      setBusy(false);
    }
  }

  // The code sheet stays open across renders (the sheet keeps the element it was opened with), so
  // it calls the latest doScan: one from when it opened would still see the session restoring.
  const doScanRef = useRef(doScan);
  doScanRef.current = doScan;

  // A printed-QR code (captured from `#code=` or `/s/:code` before React started, or read by the
  // in-app camera) or a code held for a visitor waits until the stored session and the data are ready. A member's is
  // claimed once; a visitor is asked to Join or sign in, and it's claimed as soon as they're in.
  useEffect(() => {
    const code = peekPendingScanCode();
    if (!code) return;
    if (legacyPayload(code) === "") {
      takePendingScanCode();
      setResult({ kind: "fail", reason: "not_found" });
      return;
    }
    if (app.restoring || app.data.status !== "ready" || busyRef.current) return;
    if (!app.isMember) {
      setHeld(code);
      if (!prompted.current) holdForJoin(code);
      return;
    }
    takePendingScanCode();
    setHeld(null);
    void doScan(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.restoring, app.data.status, app.isMember, location.key, busy, cameraReads, codesKept]);

  // The "+10" moment, about 1.1 s in all: count up, land with a burst and a tap, then fill the
  // bar and roll the balance, then the copy reacts. Reduced motion shows the settled state at once.
  useLayoutEffect(() => {
    if (!result) return;
    resultActionRef.current?.focus({ preventScroll: true });
    if (result.kind !== "ok") return;
    if (prefersReducedMotion()) {
      setSayIn(true);
      return;
    }
    const frames: number[] = [];
    const timers: number[] = [];
    const target = result.crossed ?? result.goal;
    if (plusRef.current) plusRef.current.textContent = "+0";
    if (balRef.current) balRef.current.textContent = formatPoints(result.before);
    const bar = barRef.current;
    if (bar && target) {
      bar.style.transition = "none";
      bar.style.transform = `scaleX(${progressTo(result.before, target)})`;
      void bar.offsetWidth;
      bar.style.transition = "";
    }
    countUp(plusRef.current, 0, result.points, SCAN_LAND_MS, "+", frames);
    timers.push(window.setTimeout(tapHaptic, SCAN_LAND_MS));
    timers.push(
      window.setTimeout(() => {
        if (bar && target) bar.style.transform = `scaleX(${progressTo(result.balance, target)})`;
        countUp(balRef.current, result.before, result.balance, 560, "", frames);
      }, SCAN_LAND_MS + 40),
    );
    timers.push(window.setTimeout(() => setSayIn(true), 1000));
    return () => {
      frames.forEach(cancelAnimationFrame);
      timers.forEach(clearTimeout);
    };
  }, [result]);

  // Also clear the reminder on expiry, cancellation or an under-21 refusal.
  useEffect(
    () =>
      onPendingScanChange(() => {
        if (!peekPendingScanCode()) {
          setHeld(null);
          prompted.current = false;
        }
      }),
    [],
  );

  const openCode = () => {
    stopCamera();
    sheet.open(
      <CodeSheet onCode={(c) => void doScanRef.current(c)} accepts={app.scanClient.accepts} />,
      "Type the code",
    );
  };
  const cameraLive = camera === "starting" || camera === "on";
  const cameraFailure = cameraLive || camera === "off" ? null : camera;

  let overlay = null;
  if (result && result.kind !== "ok") {
    const [title, text] =
      result.kind === "replayed"
        ? ["Already scanned", "That code is already on your account. Each code counts once."]
        : FAILURE_COPY[result.reason];
    overlay = (
      <div className="sr sr-used" data-testid="scan-failed">
        <p className="sr-h">{title}</p>
        <p>{text}</p>
        {result.kind === "fail" && result.reason === "legacy_unavailable" && <MigrationHelp />}
        <div className="sr-act one">
          <button
            type="button"
            className="btn btn-teal"
            onClick={() => setResult(null)}
            ref={resultActionRef}
          >
            Scan another
          </button>
        </div>
      </div>
    );
  } else if (result?.kind === "ok") {
    const target = result.crossed ?? result.goal;
    const drop = hero.kind === "drop" ? hero : null;
    let say = "";
    let sub = "";
    if (result.crossed && result.crossed.id === dropLeadId && drop) {
      say = "You’re in for the drop";
      sub =
        drop.phase === "live"
          ? "Redeem it now, while they last."
          : `Redeem it ${dropWhenLong(Date.parse(drop.drop.startsAt))}.`;
    } else if (result.crossed) {
      say = `You can get the ${result.crossed.shortName}`;
      sub = pickupWhereLine(app.data.stores.length);
    } else if (app.data.status === "ready") {
      const g = goalCopy(result.balance, rungs, {
        dropLeadId,
        dropVoice: true,
        catalogEmpty: app.data.catalog.items.length === 0,
      });
      say = g.say;
      if (g.goal) {
        const packs = packsTo(g.remaining, app.data.catalog.pointsPerPack);
        if (packs !== null) sub = `${packs} more ${packs === 1 ? "pack" : "packs"} to go.`;
      }
    }
    overlay = (
      <div className={`sr v${1 + (scans % 2)}`} data-testid="scan-result">
        <p className="sr-plus num go">
          {prefersReducedMotion() ? null : <Burst key={scans} delay={SCAN_LAND_MS - 40} />}
          <span ref={plusRef} data-testid="scan-plus" aria-hidden="true">
            +{formatPoints(result.points)}
          </span>
          <span className="vh">Plus {formatPoints(result.points)} points</span>
        </p>
        <p className="sr-lab">{result.first ? "Your first points are in" : "Points added"}</p>
        {target ? (
          <div className="sr-prog">
            <div className="sr-row">
              <p className="sr-bal num">
                <span ref={balRef} data-testid="scan-balance">
                  {formatPoints(result.balance)}
                </span>
                <small>pts</small>
              </p>
              <p className="sr-goal">
                {target.shortName} · {formatPoints(target.points)}
                <ItemPhoto item={target} className="" />
              </p>
            </div>
            <div className="sr-bar">
              <i
                ref={barRef}
                data-testid="scan-bar"
                style={{ transform: `scaleX(${progressTo(result.balance, target)})` }}
              />
            </div>
          </div>
        ) : null}
        <p className={`sr-say${sayIn ? " in" : ""}`} data-testid="scan-say">
          {say}
          {sub ? <small>{sub}</small> : null}
        </p>
        <div className="sr-act">
          <button
            type="button"
            className="btn btn-teal"
            onClick={() => setResult(null)}
            ref={resultActionRef}
          >
            Scan another
          </button>
          <Link className="btn btn-ghost-w" to="/rewards">
            {result.crossed ? "Get it" : "Rewards"}
          </Link>
        </div>
        {__DEMO_CONTENT__ && result.code ? (
          <button
            type="button"
            className="linkbtn"
            onClick={() => result.code && void doScan(result.code)}
            disabled={busy}
          >
            Demo: scan the same code again
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="scan-stage" data-testid="scan-stage">
      <div
        className="cam"
        aria-hidden="true"
        style={{ backgroundImage: `url(${mediaUrl("photos/packs-tight.jpg")})` }}
      />
      <div className="scan-ui">
        <div className="scan-hd">
          {app.data.catalog.pointsPerPack ? (
            <p className="k">
              1 × 12-pack ={" "}
              <span className="price-points">{app.data.catalog.pointsPerPack} pts</span>
            </p>
          ) : null}
          <h1 className="dh">
            Scan it.
            <br />
            Stack it.
          </h1>
          <p className="line">
            <Packs>{`${CURRENT_PACKS}. `}</Packs>
            <strong>
              <Packs>Scratch the card in each 12-pack to earn points.</Packs>
            </strong>
            {app.isMember || app.restoringMember ? "" : " Join or sign in after scanning."}
          </p>
        </div>
        <figure className="scan-how" data-testid="scan-how">
          {/* Always in the page so the stream has somewhere to land; hidden until it runs. */}
          <div className="scan-cam" hidden={!cameraLive} data-testid="scan-cam">
            <video ref={videoRef} muted playsInline aria-hidden="true" />
            <span className="scan-cam-f" aria-hidden="true" />
          </div>
          {cameraLive ? null : <ScanCardArt />}
          {cameraFailure ? (
            <p className="scan-cam-msg" role="status" data-testid="scan-cam-failed">
              {CAMERA_FAILURE_COPY[cameraFailure]}
            </p>
          ) : null}
          <figcaption>
            {cameraLive
              ? camera === "on"
                ? "Point your camera at the QR on the code card."
                : "Starting the camera…"
              : cameraFailure
                ? "Tap “Type the code instead” to enter the printed code."
                : "Tap “Scan with camera” and point it at the QR on the card."}
          </figcaption>
          {cameraLive ? (
            <p className="scan-cam-hint" role="status" data-testid="scan-not-ours">
              {notOurs ? "That’s not a Current Guam code." : ""}
            </p>
          ) : null}
        </figure>
        <div className="scan-ctl">
          {held && !app.isMember && !app.restoring ? (
            <div className="scan-held" data-testid="scan-held">
              <p>Your code is saved. Join or sign in to add its points.</p>
              <button
                type="button"
                className="btn btn-teal"
                onClick={() => openJoin({ type: "scan" })}
              >
                Join or sign in
              </button>
              <button type="button" className="linkbtn" onClick={() => setPendingScanCode(null)}>
                Cancel scan
              </button>
            </div>
          ) : null}
          {/* The simulated camera makes fake codes, so it's offered only where claims are demo
              claims (the preview's demo member, or a build with no API). */}
          {__DEMO_CONTENT__ && app.scanClient.source === "demo" ? (
            <>
              <button
                type="button"
                className="shutter"
                aria-label="Scan a code. Demo: simulates the camera"
                onClick={() => void doScan(demoClaimCode())}
                disabled={busy}
                data-testid="scan-shutter"
              >
                <span />
              </button>
              <p className="shutter-l">Demo: tap to simulate a scan</p>
            </>
          ) : null}
          {cameraLive ? (
            <button type="button" className="btn btn-teal" onClick={stopCamera}>
              Stop camera
            </button>
          ) : camera === "unsupported" ? null : (
            <button
              type="button"
              className="btn btn-teal"
              onClick={startCamera}
              disabled={busy}
              data-testid="scan-camera"
            >
              {cameraFailure ? "Try the camera again" : "Scan with camera"}
            </button>
          )}
          <button type="button" className="btn btn-ghost-w" onClick={openCode} disabled={busy}>
            Type the code instead
          </button>
        </div>
      </div>
      <div className={`sr-wrap${overlay ? " on" : ""}`} aria-live="polite">
        {overlay}
      </div>
    </div>
  );
}

function ScanCardArt() {
  return (
    <svg className="scan-card" viewBox="0 0 180 116" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="176"
        height="112"
        rx="10"
        fill="#fff"
        stroke="#27ccc0"
        strokeWidth="4"
      />
      <rect x="17" y="20" width="50" height="8" rx="4" fill="#161616" />
      <rect x="17" y="34" width="34" height="5" rx="2.5" fill="#0a6a63" />
      {/* A few printed marks under the scratched foil, never a working code. */}
      <g transform="translate(90 28)" fill="#161616" className="scan-print">
        <path fillRule="evenodd" d="M0 0h24v24H0zM4 4v16h16V4zM0 40h24v24H0zM4 44v16h16V44z" />
        <path d="M8 8h8v8H8zM8 48h8v8H8zM28 0h8v4h-8zM28 8h4v8h8v4H28zM0 28h8v4h4v4H4v-4H0zM12 28h4v4h-4zM20 28h8v-4h8v8h-8v4h-8zM28 40h8v8h-4v4h-4zM28 56h4v4h8v4H28z" />
      </g>
      <path
        className="scan-foil"
        d="M130 20h28q4 0 4 4v72q0 4-4 4h-43l6-14-5 1 10-22-7 4 10-24-6 2 9-20-6 2z"
        fill="#b2b9c1"
        stroke="#626b74"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M137 22h9l-14 32-3-4zm23 0v17l-23 52-6-4zm0 32v9l-15 35h-4z" fill="#dbe0e5" />
      <path
        d="M20 62q10 23 50 7M54 59l18 9-10 18"
        fill="none"
        stroke="#0a6a63"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** In-app `/s/:code`: keep the code, then show `/scan` without it in the URL. */
export function ShortLinkRedirect() {
  const { code } = useParams<{ code?: string }>();
  if (code) setPendingScanCode(code);
  return <Navigate to="/scan" replace />;
}
