import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppState } from "../state/AppState";
import { rewardsMode } from "../lib/rewardsMode";
import { RichText } from "../components/RichText";
import { IconBack } from "../components/Icons";
import { Footer } from "../components/Shell";
import { holdTaps } from "../components/tapShield";
import { useLiveDrawing } from "../state/useLiveDrawing";
import { loadLegalPages, type LegalPageKey, type LegalPageText } from "../data/legal";

/**
 * Current Guam's legal pages (slice L1). The words are the ones staff keep on the admin's Legal
 * pages screen, with the date they last changed; nothing here is hard-coded legal text.
 */
const PAGES: Record<LegalPageKey, { title: string; path: string }> = {
  terms: { title: "Terms", path: "/terms" },
  privacy: { title: "Privacy", path: "/privacy" },
  official_rules: { title: "Official Rules", path: "/rules" },
};

const GUAM_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  month: "long",
  day: "numeric",
  year: "numeric",
});

type LoadState =
  { status: "loading" } | { status: "ready"; page: LegalPageText } | { status: "error" };

function useLegalPage(key: LegalPageKey) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    RichText.preload();
    void loadLegalPages().then((pages) => {
      if (!active) return;
      setState(pages ? { status: "ready", page: pages[key] } : { status: "error" });
    });
    return () => {
      active = false;
    };
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}

function DrawingStatus({ live }: { live: boolean }) {
  const { data } = useAppState();
  return (
    <p className="line">
      {data.status === "ready" && !live ? "No prize drawings are running now. " : null}
      <Link className="linkbtn" to="/rewards">
        How points work
      </Link>
    </p>
  );
}

function LegalPage({ pageKey }: { pageKey: LegalPageKey }) {
  const { title } = PAGES[pageKey];
  const { state, retry } = useLegalPage(pageKey);
  const live = useLiveDrawing();
  const others = (Object.keys(PAGES) as LegalPageKey[]).filter(
    (key) => key !== pageKey && (key !== "official_rules" || live),
  );
  return (
    <div className="wrap legal">
      <Link className="back" to="/">
        <IconBack />
        Go home
      </Link>
      <p className="k">Current Guam{rewardsMode() === "off" ? "" : " · Rewards"}</p>
      <h1 className="dh">{title}</h1>
      {pageKey === "official_rules" && rewardsMode() === "native" ? (
        <DrawingStatus live={live} />
      ) : null}
      {state.status === "loading" ? (
        <p className="line" aria-busy="true" data-testid="legal-loading">
          Loading…
        </p>
      ) : state.status === "error" ? (
        <div className="legal-err" role="alert" data-testid="legal-error">
          <p className="line">This page didn’t load. Check your connection and try again.</p>
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {state.page.updatedAt ? (
            <p className="legal-date" data-testid="legal-updated">
              Last updated {GUAM_DATE.format(new Date(state.page.updatedAt))}.
            </p>
          ) : null}
          {/* Words next to a link keep their own taps in Safari (see tapShield). */}
          <div ref={markLinks}>
            <RichText
              markdown={state.page.markdown}
              preset="full"
              className="legal-body"
              data-testid="legal-body"
            />
          </div>
        </>
      )}
      <div className="legal-x" ref={holdTaps}>
        {live ? (
          <p>
            Current Guam Rewards uses one set of Terms, one Privacy Policy and one set of Official
            Rules for prize drawings.
          </p>
        ) : null}
        <p>
          See also{" "}
          {others.map((key, index) => (
            <span key={key}>
              {index > 0 ? " and " : ""}
              <Link to={PAGES[key].path}>{PAGES[key].title}</Link>
            </span>
          ))}
          .
        </p>
      </div>
      <Footer />
    </div>
  );
}

/**
 * Holds taps on the page's words and drops the room after a link that punctuation follows. The
 * text renderer loads lazily, so the links are marked again whenever the text changes.
 */
function markLinks(el: HTMLElement | null) {
  if (!el) return;
  holdTaps(el);
  const mark = () =>
    el.querySelectorAll("a").forEach((link) => {
      const next = link.nextSibling;
      const punct =
        next?.nodeType === Node.TEXT_NODE && /^[.,;:!?)\u2019\u201d]/.test(next.textContent ?? "");
      if (link.classList.contains("pre-punct") !== punct) link.classList.toggle("pre-punct", punct);
    });
  mark();
  const observer = new MutationObserver(mark);
  observer.observe(el, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}

export function TermsPage() {
  return <LegalPage pageKey="terms" />;
}

export function PrivacyPage() {
  return <LegalPage pageKey="privacy" />;
}

export function RulesPage() {
  return <LegalPage pageKey="official_rules" />;
}

export function NotFoundPage() {
  return (
    <div className="wrap legal">
      <p className="k">Current Guam</p>
      <h1 className="dh">Not here</h1>
      <p className="line">That page doesn’t exist. Check the address or start again from home.</p>
      <p>
        <Link className="btn btn-primary" to="/">
          Go home
        </Link>
      </p>
      <Footer />
    </div>
  );
}
