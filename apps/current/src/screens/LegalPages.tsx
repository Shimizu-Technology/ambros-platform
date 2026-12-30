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
          <div ref={fitLinks}>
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
 * Holds taps on the page's words, and narrows the tap area of any two links whose padded areas
 * would meet (for example an email address with a phone number on the line below), so a tap on
 * one link's words never opens the other. Rechecked when the text or the width changes.
 */
function fitLinks(el: HTMLElement | null) {
  if (!el) return;
  holdTaps(el);
  const fonts = document.fonts;
  let frame = 0;
  const fit = () => {
    // One font can rewrap links without resizing the paragraph while another font
    // still holds up loadingdone. Leave the text unpadded throughout that interval.
    // A font request that hangs keeps the links unpadded until it settles: that is
    // intended, since unpadded links can never overlap.
    const loading = fonts?.status === "loading";
    el.classList.toggle("legal-links-fit", !loading);
    if (loading) return;

    const links = [...el.querySelectorAll("a")];
    links.forEach((link) => link.classList.remove("tight"));
    // Measure every link with its full tap area, including a keyboard-focused one
    // (focus drops its padding only for the ring), so blur can't restore an overlap.
    el.classList.add("legal-measuring");
    const boxes = links.map((link) => [...link.getClientRects()]);
    el.classList.remove("legal-measuring");
    const meet = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    boxes.forEach((own, i) => {
      const close = boxes.some(
        (other, j) => j !== i && own.some((a) => other.some((b) => meet(a, b))),
      );
      if (close) links[i]?.classList.add("tight");
    });
  };
  const queue = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  };
  let active = true;
  const watchFonts = () => {
    fit();
    // Each loading cycle has its own ready promise. WebKit can skip loadingdone on failure.
    void fonts?.ready?.then(() => {
      if (active) queue();
    });
  };
  watchFonts();
  const mutations = new MutationObserver(queue);
  mutations.observe(el, { childList: true, subtree: true, characterData: true });
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
  resize?.observe(el);
  if (!resize) window.addEventListener("resize", queue);
  fonts?.addEventListener?.("loading", watchFonts);
  fonts?.addEventListener?.("loadingdone", queue);
  return () => {
    active = false;
    cancelAnimationFrame(frame);
    if (!resize) window.removeEventListener("resize", queue);
    fonts?.removeEventListener?.("loading", watchFonts);
    fonts?.removeEventListener?.("loadingdone", queue);
    mutations.disconnect();
    resize?.disconnect();
  };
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
