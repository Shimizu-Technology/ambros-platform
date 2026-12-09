import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useOpenJoin } from "../components/Shell";
import { useSheet } from "../components/Sheet";
import { ItemPhoto } from "../components/Media";
import { demoClaimCode, normalizeClaimCode } from "../data/clients";
import type { RewardItem } from "../data/types";
import { demoControlsEnabled, mediaUrl } from "../lib/config";
import { crossedRung, goalCopy, nextRung, packsTo, progressTo } from "../lib/ladder";
import { dropWhenLong } from "../lib/time";
import { useAppState } from "../state/AppState";
import { useDrop } from "../state/useDrop";

type Result =
  | {
      kind: "ok";
      code: string;
      points: number;
      before: number;
      balance: number;
      goal: RewardItem | null;
      crossed: RewardItem | null;
      first: boolean;
    }
  | { kind: "used"; code: string };

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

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
    el.textContent = `${prefix}${Math.round(from + (to - from) * eased)}`;
    if (p < 1) frames.push(requestAnimationFrame(step));
  };
  frames.push(requestAnimationFrame(step));
}

function CodeSheet({ onCode }: { onCode: (code: string) => void }) {
  const sheet = useSheet();
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (normalizeClaimCode(value).length !== 9) {
      setMsg("Check the code: it’s 9 letters and numbers, like K7Q-2MX-4PD.");
      return;
    }
    sheet.close();
    onCode(value);
  };
  return (
    <form onSubmit={submit} noValidate data-testid="code-sheet">
      <div className="p-in">
        <p className="k">Scan</p>
        <h2 className="p-title">Type the code</h2>
        <p className="p-text">
          It’s the 9 letters and numbers under the silver coating, like K7Q-2MX-4PD.
        </p>
        <label className="vh" htmlFor="codeIn">
          12-pack code
        </label>
        <input
          id="codeIn"
          className="codein"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="K7Q-2MX-4PD"
          maxLength={11}
          value={value}
          onChange={(e) => {
            setValue(e.target.value.toUpperCase());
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

export function ScanScreen() {
  const app = useAppState();
  const { rungs, dropLeadId, hero } = useDrop();
  const sheet = useSheet();
  const openJoin = useOpenJoin();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ code?: string }>();
  const [result, setResult] = useState<Result | null>(null);
  const [scans, setScans] = useState(0);
  const pointsRef = useRef(app.points);
  pointsRef.current = app.points;
  const plusRef = useRef<HTMLSpanElement | null>(null);
  const balRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLElement | null>(null);
  const [sayIn, setSayIn] = useState(true);
  const resultActionRef = useRef<HTMLButtonElement | null>(null);

  async function doScan(code: string, first = false) {
    if (!app.isMember) {
      openJoin({ type: "scan", code });
      return;
    }
    const res = await app.clients.scan.claim(code);
    if (!res.ok) {
      if (res.reason === "used") setResult({ kind: "used", code });
      return;
    }
    const before = pointsRef.current;
    const balance = before + res.points;
    app.addPoints(res.points);
    // The copy starts hidden so it can react after the count-up (shown at once under reduced motion).
    setSayIn(prefersReducedMotion());
    setResult({
      kind: "ok",
      code,
      points: res.points,
      before,
      balance,
      goal: nextRung(balance, rungs),
      crossed: crossedRung(before, balance, rungs),
      first,
    });
    setScans((n) => n + 1);
  }

  // /s/:code (printed QR) and the post-Join hand-off both claim once on arrival.
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const fromJoin = (location.state as { claimCode?: string; first?: boolean } | null)?.claimCode;
    const code = fromJoin ?? params.code;
    if (!code || handled.current === location.key) return;
    handled.current = location.key;
    void doScan(code, Boolean(fromJoin));
    // Drop the hand-off from history so Back never claims it twice. (A printed /s/:code claimed
    // again just reports "Already scanned"; the QR-claim API in p2.05 is idempotent per account.)
    if (fromJoin) navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, params.code]);

  // The "+10" moment: count up, then fill the bar and roll the balance, then the copy reacts.
  // Reduced motion shows the settled state at once.
  useLayoutEffect(() => {
    if (!result || result.kind !== "ok") return;
    resultActionRef.current?.focus({ preventScroll: true });
    if (prefersReducedMotion()) {
      setSayIn(true);
      return;
    }
    const frames: number[] = [];
    const timers: number[] = [];
    const target = result.crossed ?? result.goal;
    if (plusRef.current) plusRef.current.textContent = "+0";
    if (balRef.current) balRef.current.textContent = String(result.before);
    const bar = barRef.current;
    if (bar && target) {
      bar.style.transition = "none";
      bar.style.transform = `scaleX(${progressTo(result.before, target)})`;
      void bar.offsetWidth;
      bar.style.transition = "";
    }
    countUp(plusRef.current, 0, result.points, 520, "+", frames);
    timers.push(
      window.setTimeout(() => {
        if (bar && target) bar.style.transform = `scaleX(${progressTo(result.balance, target)})`;
        countUp(balRef.current, result.before, result.balance, 720, "", frames);
      }, 560),
    );
    timers.push(window.setTimeout(() => setSayIn(true), 1320));
    return () => {
      frames.forEach(cancelAnimationFrame);
      timers.forEach(clearTimeout);
    };
  }, [result]);

  const openCode = () => sheet.open(<CodeSheet onCode={(c) => void doScan(c)} />, "Type the code");

  let overlay = null;
  if (result?.kind === "used") {
    overlay = (
      <div className="sr sr-used" data-testid="scan-used">
        <p className="sr-h">Already scanned</p>
        <p>Code {result.code} is already on your account. Each code counts once.</p>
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
    let say: string;
    let sub = "";
    if (result.crossed && result.crossed.id === dropLeadId && drop) {
      say = "You’re in for the drop";
      sub =
        drop.phase === "live"
          ? "Redeem it now, while they last."
          : `Redeem it ${dropWhenLong(Date.parse(drop.drop.startsAt))}.`;
    } else if (result.crossed) {
      say = `You can get the ${result.crossed.shortName}`;
      sub = "Pick it up at one of 7 stores.";
    } else if (result.goal) {
      const g = goalCopy(result.balance, rungs, { dropLeadId, dropVoice: true });
      say = g.say;
      const packs = packsTo(g.remaining);
      sub = `${packs} more ${packs === 1 ? "pack" : "packs"} to go.`;
    } else say = "Top of the ladder";
    overlay = (
      <div className={`sr v${1 + (scans % 2)}`} data-testid="scan-result">
        <p className="sr-plus num go">
          <span ref={plusRef} data-testid="scan-plus" aria-hidden="true">
            +{result.points}
          </span>
          <span className="vh">Plus {result.points} points</span>
        </p>
        <p className="sr-lab">{result.first ? "Your first points are in" : "Points added"}</p>
        {target ? (
          <div className="sr-prog">
            <div className="sr-row">
              <p className="sr-bal num">
                <span ref={balRef} data-testid="scan-balance">
                  {result.balance}
                </span>
                <small>pts</small>
              </p>
              <p className="sr-goal">
                {target.shortName} · {target.points}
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
          <small>{sub}</small>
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
        {demoControlsEnabled() ? (
          <button type="button" className="linkbtn" onClick={() => void doScan(result.code)}>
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
          <p className="k">1 twelve-pack = 10 pts</p>
          <h1 className="dh">
            Scan it.
            <br />
            Stack it.
          </h1>
          <p className="line">
            Open your phone’s camera and point it at the code under the silver coating in any Bud
            Family or Michelob Ultra 12-pack. It opens right here.
            {app.isMember ? "" : " Your first scan signs you up."}
          </p>
        </div>
        <div className="vf">
          <div className="vf-box" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <span>Line up the code inside the frame</span>
          </div>
        </div>
        <div className="scan-ctl">
          {demoControlsEnabled() ? (
            <>
              <button
                type="button"
                className="shutter"
                aria-label="Scan a code. Demo: simulates the camera"
                onClick={() => void doScan(demoClaimCode())}
                data-testid="scan-shutter"
              >
                <span />
              </button>
              <p className="shutter-l">Demo: tap to simulate a scan</p>
            </>
          ) : null}
          <button type="button" className="linkbtn lt" onClick={openCode}>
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
