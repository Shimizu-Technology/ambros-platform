import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { LOGO_BLACK, LOGO_WHITE, mediaUrl, RESPONSIBILITY_URL } from "../lib/config";
import { formatPoints } from "../lib/points";
import { rewardsMode, rewardsUrl } from "../lib/rewardsMode";
import { loadLegalPages } from "../data/legal";
import { telHref, useMemberSupport } from "../lib/memberSupport";
import { useLiveDrawing } from "../state/useLiveDrawing";
import { useAppState } from "../state/AppState";
import { useSheet } from "./Sheet";
import { JoinFlow } from "../flows/JoinFlow";
import { TabIconDrop, TabIconEvents, TabIconRewards, TabIconScan } from "./Icons";

export const TABS = [
  { to: "/", label: "Drop", icon: TabIconDrop },
  { to: "/events", label: "Events", icon: TabIconEvents },
  { to: "/scan", label: "Scan", icon: TabIconScan },
  { to: "/rewards", label: "Rewards", icon: TabIconRewards },
] as const;

function visibleTabs() {
  return TABS.filter(({ to }) => rewardsMode() !== "off" || to === "/" || to === "/events");
}

function tabUrl(to: string) {
  return rewardsMode() === "external" && (to === "/scan" || to === "/rewards") ? rewardsUrl() : to;
}

/** Which tab a path belongs to: Shop all sits under Rewards, /s/:code under Scan. */
export function tabFor(pathname: string): string | null {
  if (pathname === "/" || pathname.startsWith("/promos/")) return "/";
  if (pathname.startsWith("/events")) return "/events";
  if (rewardsMode() !== "native") return null;
  if (pathname.startsWith("/scan") || pathname.startsWith("/s/")) return "/scan";
  if (/^\/(rewards|member|join|items)(\/|$)/.test(pathname)) return "/rewards";
  return null;
}

export function useOpenJoin() {
  const sheet = useSheet();
  return (pending?: Parameters<typeof JoinFlow>[0]["pending"]) =>
    sheet.open(<JoinFlow pending={pending ?? null} />, "Join Rewards", "/join");
}

/** Opens the same sheet on its returning-member step. */
export function useOpenSignIn() {
  const sheet = useSheet();
  return () => sheet.open(<JoinFlow pending={null} startAt="signin" />, "Sign in", "signin");
}

function HeaderRight() {
  const { isMember, points, restoringMember } = useAppState();
  const openJoin = useOpenJoin();
  const openSignIn = useOpenSignIn();
  if (rewardsMode() === "off") return null;
  if (rewardsMode() === "external") {
    return (
      <>
        <a className="hd-signin" href={rewardsUrl()}>
          Sign in
        </a>
        <a className="btn btn-primary btn-sm" href={rewardsUrl()}>
          Join
        </a>
      </>
    );
  }
  if (restoringMember) {
    // Holds the points chip's place while the stored session comes back.
    return (
      <span className="ptschip ptschip-wait" aria-hidden="true" data-testid="header-restoring">
        <b className="num">0</b> pts
      </span>
    );
  }
  if (isMember) {
    return (
      // The name starts with the visible "200 pts" (WCAG 2.5.3 label in name), so voice control
      // users can say what they see.
      <Link
        className="ptschip"
        to="/rewards"
        aria-label={`${formatPoints(points)} pts, open Rewards`}
      >
        <b className="num">{formatPoints(points)}</b> pts
      </Link>
    );
  }
  return (
    <>
      <button type="button" className="hd-signin" onClick={openSignIn}>
        Sign in
      </button>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => openJoin()}>
        Join
      </button>
    </>
  );
}

export function Header() {
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);
  const current = tabFor(pathname);
  const overHero = pathname === "/" && !scrolled;

  return (
    <header
      className={`top${overHero ? " over" : ""}${scrolled ? " scrolled" : ""}`}
      data-testid="site-header"
    >
      <div className="in">
        <Link className="brand" to="/" aria-label="Current Guam, Drop">
          <img
            className="logo logo-b"
            src={mediaUrl(LOGO_BLACK)}
            alt="Current Guam"
            width={350}
            height={149}
          />
          <img className="logo logo-w" src={mediaUrl(LOGO_WHITE)} alt="" width={350} height={149} />
        </Link>
        <nav className="dnav" aria-label="Main">
          {visibleTabs().map((t) => (
            <NavLink
              key={t.to}
              to={tabUrl(t.to)}
              aria-current={current === t.to ? "page" : undefined}
              end={t.to === "/"}
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
        <div className="hd-r">
          <HeaderRight />
        </div>
      </div>
    </header>
  );
}

export function TabBar() {
  const { pathname } = useLocation();
  const current = tabFor(pathname);
  return (
    <nav className="tabbar" aria-label="Tabs">
      <div className="in">
        {visibleTabs().map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={tabUrl(to)}
            className={`tab${to === "/scan" ? " tab-scan" : ""}`}
            aria-current={current === to ? "page" : undefined}
            data-testid={`tab-${label.toLowerCase()}`}
          >
            {to === "/scan" ? (
              <span className="ti">
                <Icon />
              </span>
            ) : (
              <Icon />
            )}
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** Demo-only controls. In-flow in the footer so they never cover a control. */
function DemoSwitch() {
  const { session, setDemoMember } = useAppState();
  if (session.status === "member" && session.kind === "live") return null;
  const on = session.status === "member";
  return (
    <button
      type="button"
      className="viewas"
      role="switch"
      aria-checked={on}
      onClick={() => setDemoMember(!on)}
      data-testid="demo-member-switch"
    >
      <span className="k2">Demo</span> Member view <span className="sw" aria-hidden="true" />
    </button>
  );
}

function SignOutLine() {
  const { session, signOut } = useAppState();
  if (session.status !== "member" || session.kind !== "live") return null;
  return (
    <p className="foot-acct">
      Signed in as {session.account.phone_masked ?? session.account.email ?? "a Rewards member"}
      <span className="foot-links">
        <Link to="/rewards/preferences">Preferences</Link>
        <button type="button" className="linkbtn" onClick={() => void signOut()}>
          Sign out
        </button>
      </span>
    </p>
  );
}

/**
 * How to reach Current Guam (the member support contact). It starts as the Ambros main line
 * and becomes the saved contact once the legal pages load: on a legal page, or here when the footer
 * first scrolls into view, so it never competes with the first screen. With Rewards off there are
 * no members, so it reads "Contact Current Guam" whatever label staff saved (no loyalty words).
 */
function SupportLine() {
  const support = useMemberSupport();
  const tel = support.phone ? telHref(support.phone) : null;
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void loadLegalPages();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <p ref={ref} className="foot-support" data-testid="footer-member-support">
      {rewardsMode() === "off" ? "Contact Current Guam" : (support.label ?? "Member support")}:{" "}
      {support.email ? (
        <a href={`mailto:${support.email}`} data-testid="footer-support-email">
          {support.email}
        </a>
      ) : null}
      {support.email && tel ? " · " : null}
      {tel ? (
        <a href={tel} data-testid="footer-support-phone">
          {support.phone}
        </a>
      ) : null}
    </p>
  );
}

export function Footer() {
  const liveDrawing = useLiveDrawing();
  const { demoData, scanClient } = useAppState();
  const native = rewardsMode() === "native";
  return (
    <footer className="foot" data-testid="site-footer">
      <p>
        <b>21+ · Enjoy responsibly.</b>{" "}
        {rewardsMode() !== "off" ? "Rewards are for Guam residents 21 and older. " : null}
        <span className="foot-links">
          <a href={RESPONSIBILITY_URL} target="_blank" rel="noopener noreferrer">
            responsibility.org
          </a>
          <Link to="/terms">Terms</Link> <Link to="/privacy">Privacy</Link>
          {liveDrawing ? <Link to="/rules">Official Rules</Link> : null}
        </span>
      </p>
      <SupportLine />
      {native ? <SignOutLine /> : null}
      <p>
        Built by{" "}
        <a
          href="https://shimizu-technology.com/?utm_source=current-guam&utm_medium=referral&utm_campaign=site-credit"
          target="_blank"
          rel="noopener"
          data-testid="footer-shimizu-credit"
        >
          Shimizu Technology
        </a>
      </p>
      {__DEMO_CONTENT__ && demoData ? (
        <p className="foot-demo" data-testid="demo-data-label">
          Preview for Ambros Inc.{" "}
          {native
            ? `Events, drops${scanClient.source === "live" ? "" : ", scans"} and the shop show demo data.`
            : "Events and promotions show demo data."}
        </p>
      ) : null}
      {__DEMO_CONTENT__ && native ? <DemoSwitch /> : null}
    </footer>
  );
}
