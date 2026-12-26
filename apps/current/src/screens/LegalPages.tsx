import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { isRaffle } from "../lib/ladder";
import { useAppState, useNow } from "../state/AppState";
import { rewardsMode } from "../lib/rewardsMode";
import { RichText } from "../components/RichText";
import { IconBack } from "../components/Icons";
import { Footer } from "../components/Shell";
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

function DrawingStatus() {
  const { data } = useAppState();
  const now = useNow(60_000);
  const live = data.catalog.items.some(
    (item) =>
      isRaffle(item) &&
      item.entriesOpen &&
      item.raffleNotice === null &&
      (!item.drawAt || Date.parse(item.drawAt) > now),
  );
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
  const others = (Object.keys(PAGES) as LegalPageKey[]).filter((key) => key !== pageKey);
  return (
    <div className="wrap legal">
      <Link className="back" to="/">
        <IconBack />
        Drop
      </Link>
      <p className="k">Current Guam{rewardsMode() === "off" ? "" : " · Rewards"}</p>
      <h1 className="dh">{title}</h1>
      {pageKey === "official_rules" && rewardsMode() === "native" ? <DrawingStatus /> : null}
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
          <RichText
            markdown={state.page.markdown}
            preset="full"
            className="legal-body"
            data-testid="legal-body"
          />
        </>
      )}
      <p className="legal-x">
        {rewardsMode() === "off"
          ? null
          : "Current Guam Rewards uses one set of Terms, one Privacy Policy and one set of Official Rules for prize drawings. "}
        See also{" "}
        {others.map((key, index) => (
          <span key={key}>
            {index > 0 ? " and " : ""}
            <Link to={PAGES[key].path}>{PAGES[key].title}</Link>
          </span>
        ))}
        .
      </p>
      <Footer />
    </div>
  );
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
      <p className="line">
        That page doesn’t exist.{" "}
        {rewardsMode() === "native"
          ? "The drop, events and your points are a tap away."
          : "Check the latest drop or browse events."}
      </p>
      <p>
        <Link className="btn btn-primary" to="/">
          Go to the drop
        </Link>
      </p>
      <Footer />
    </div>
  );
}
