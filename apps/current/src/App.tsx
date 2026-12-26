import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Link, matchPath, Route, Routes, useLocation } from "react-router-dom";
import { APP_PATHS, PUBLIC_PATHS, REWARDS_PATHS } from "./lib/routes";
import { rewardsMode } from "./lib/rewardsMode";
import { RewardsHandoff, RewardsLanding } from "./screens/RewardsLanding";
import { ScrollManager } from "./components/ScrollManager";
import { SheetProvider, useSheet } from "./components/Sheet";
import { Header, TabBar, tabFor } from "./components/Shell";
import type { DataClients } from "./data/clients";
import { readDemoParams } from "./lib/config";
import type { DropPhase } from "./lib/dropState";
import { ERROR_COPY, REWARDS_CLOSED_EVENT, type RewardsApi } from "./lib/rewardsApi";
import { DropScreen, PromoLanding } from "./screens/DropScreen";
import { EventsScreen } from "./screens/EventsScreen";
import { NotFoundPage, PrivacyPage, RulesPage, TermsPage } from "./screens/LegalPages";
import { MemberNotice } from "./components/MemberNotice";
import { PreferencesScreen } from "./screens/PreferencesScreen";
import { RewardsScreen } from "./screens/RewardsScreen";
import { ScanScreen, ShortLinkRedirect } from "./screens/ScanScreen";
import { ShopScreen } from "./screens/ShopScreen";
import { AppStateProvider, type Session } from "./state/AppState";

// Only static labels belong in browser history. Never include codes, IDs or query strings.
const TITLES: Record<(typeof APP_PATHS)[number] | "signin", string> = {
  "/": "Drop",
  "/promos/:slug": "Promotion",
  "/events": "Events",
  "/events/:slug": "Event",
  "/terms": "Terms",
  "/privacy": "Privacy",
  "/rules": "Official Rules",
  "/join": "Join Rewards",
  signin: "Sign in",
  "/scan": "Scan",
  "/s/:code": "Scan",
  "/rewards": "Rewards",
  "/rewards/preferences": "Preferences",
  "/rewards/shop": "Shop",
  "/rewards/shop/:category": "Shop",
  "/rewards/items/:id": "Reward item",
  "/items/:id": "Reward item",
  "/member": "Rewards",
  "/member/preferences": "Preferences",
};

const VIEW_BY_TAB: Record<string, string> = {
  "/": "drop",
  "/events": "events",
  "/scan": "scan",
  "/rewards": "rewards",
};

/**
 * `body[data-view]` drives the per-screen chrome (dark tab bar on Scan, header over the hero).
 * A layout effect, so it lands before the first paint: set after it, the Drop's header turned
 * fixed on a painted page and everything under it jumped up (p3.02, a measured layout shift).
 */
function ViewMarker() {
  const { pathname } = useLocation();
  const { titlePath } = useSheet();
  useLayoutEffect(() => {
    const path = titlePath ?? APP_PATHS.find((pattern) => matchPath(pattern, pathname));
    document.title = `${path ? TITLES[path] : "Page not found"} · Current Guam`;
    const tab = tabFor(pathname);
    document.body.dataset.view = (tab && VIEW_BY_TAB[tab]) || "page";
  }, [pathname, titlePath]);
  return null;
}

/**
 * The screen a path shows, for the fade: a promo link is the Drop screen, and every Shop category
 * is one Shop screen (switching categories is not a screen change).
 */
function screenKey(pathname: string): string {
  if (pathname.startsWith("/promos/")) return "/";
  if (pathname.startsWith("/events/")) return "/events";
  if (pathname.startsWith("/items/") || pathname.startsWith("/rewards/items/")) return "/rewards";
  if (pathname.startsWith("/rewards/shop")) return "/rewards/shop";
  return pathname;
}

/**
 * Fades each screen in, and lets its lists rise in, when the screen changes. Never on the first
 * load, so the Drop hero and the Rewards ladder paint at once. Opacity only: a transform here would
 * become the containing block for the Scan stage and the sheets, which are `position: fixed`. Scan
 * has its own full-screen stage, so it skips this.
 */
function ScreenFade({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const screen = screenKey(pathname);
  const [initial] = useState(screen);
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    if (screen !== initial) setMoved(true);
  }, [screen, initial]);
  const fade = (moved || screen !== initial) && tabFor(pathname) !== "/scan";
  return (
    <div key={screen} className={fade ? "screen-in" : undefined} data-testid="screen">
      {children}
    </div>
  );
}

const publicScreens: Record<(typeof PUBLIC_PATHS)[number], ReactNode> = {
  "/": <DropScreen />,
  "/promos/:slug": <PromoLanding />,
  "/events": <EventsScreen />,
  "/events/:slug": <EventsScreen />,
  "/terms": <TermsPage />,
  "/privacy": <PrivacyPage />,
  "/rules": <RulesPage />,
};

const memberScreens: Record<(typeof REWARDS_PATHS)[number], ReactNode> = {
  "/join": <RewardsLanding />,
  "/scan": <ScanScreen />,
  "/s/:code": <ShortLinkRedirect />,
  "/rewards": <RewardsScreen />,
  "/rewards/preferences": <PreferencesScreen />,
  "/rewards/shop": <ShopScreen />,
  "/rewards/shop/:category": <ShopScreen />,
  "/rewards/items/:id": <RewardsLanding />,
  "/items/:id": <RewardsLanding />,
  "/member": <RewardsScreen />,
  "/member/preferences": <PreferencesScreen />,
};

function Shell() {
  const { open } = useSheet();
  useEffect(() => {
    const showClosed = () =>
      open(
        <>
          <div className="done">
            <h2 tabIndex={-1} data-autofocus>
              {ERROR_COPY.rewards_closed}
            </h2>
            <p>Check back later. You can still browse events and drops.</p>
          </div>
          <div className="pfoot">
            <Link className="btn btn-primary btn-block" to="/events" replace>
              Browse events
            </Link>
          </div>
        </>,
        ERROR_COPY.rewards_closed,
      );
    window.addEventListener(REWARDS_CLOSED_EVENT, showClosed);
    return () => window.removeEventListener(REWARDS_CLOSED_EVENT, showClosed);
  }, [open]);

  return (
    <>
      <ScrollManager />
      <ViewMarker />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        {rewardsMode() === "native" ? <MemberNotice /> : null}
        <ScreenFade>
          <Routes>
            {PUBLIC_PATHS.map((path) => (
              <Route key={path} path={path} element={publicScreens[path]} />
            ))}
            {REWARDS_PATHS.map((path) => (
              <Route
                key={path}
                path={path}
                element={rewardsMode() === "native" ? memberScreens[path] : <RewardsHandoff />}
              />
            ))}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </ScreenFade>
      </main>
      <TabBar />
    </>
  );
}

export function App({
  clients,
  rewardsApi,
  initialSession,
  initialDropOverride,
}: {
  clients?: DataClients;
  rewardsApi?: RewardsApi;
  initialSession?: Session;
  initialDropOverride?: DropPhase | null;
}) {
  const demo =
    typeof window === "undefined"
      ? { drop: null, member: false }
      : readDemoParams(window.location.search);
  return (
    <AppStateProvider
      clients={clients}
      rewardsApi={rewardsApi}
      initialSession={
        rewardsMode() !== "native"
          ? { status: "visitor" }
          : (initialSession ?? (demo.member ? { status: "member", kind: "demo" } : undefined))
      }
      initialDropOverride={initialDropOverride ?? demo.drop}
    >
      <SheetProvider>
        <Shell />
      </SheetProvider>
    </AppStateProvider>
  );
}
