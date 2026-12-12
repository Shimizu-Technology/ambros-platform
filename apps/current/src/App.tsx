import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { ScrollManager } from "./components/ScrollManager";
import { SheetProvider } from "./components/Sheet";
import { Header, TabBar, tabFor } from "./components/Shell";
import type { DataClients } from "./data/clients";
import { readDemoParams } from "./lib/config";
import type { DropPhase } from "./lib/dropState";
import type { RewardsApi } from "./lib/rewardsApi";
import { DropScreen, PromoLanding } from "./screens/DropScreen";
import { EventsScreen } from "./screens/EventsScreen";
import { NotFoundPage, PrivacyPage, RulesPage, TermsPage } from "./screens/LegalPages";
import { MemberNotice } from "./components/MemberNotice";
import { PreferencesScreen } from "./screens/PreferencesScreen";
import { RewardsScreen } from "./screens/RewardsScreen";
import { ScanScreen, ShortLinkRedirect } from "./screens/ScanScreen";
import { ShopScreen } from "./screens/ShopScreen";
import { AppStateProvider, type Session } from "./state/AppState";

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
  useLayoutEffect(() => {
    const tab = tabFor(pathname);
    document.body.dataset.view = (tab && VIEW_BY_TAB[tab]) || "page";
  }, [pathname]);
  return null;
}

/**
 * The screen a path shows, for the fade: a promo link is the Drop screen, and every Shop category
 * is one Shop screen (switching categories is not a screen change).
 */
function screenKey(pathname: string): string {
  if (pathname.startsWith("/promos/")) return "/";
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

function Shell() {
  return (
    <>
      <ScrollManager />
      <ViewMarker />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main">
        <MemberNotice />
        <ScreenFade>
          <Routes>
            <Route path="/" element={<DropScreen />} />
            <Route path="/promos/:slug" element={<PromoLanding />} />
            <Route path="/events" element={<EventsScreen />} />
            <Route path="/scan" element={<ScanScreen />} />
            <Route path="/s/:code" element={<ShortLinkRedirect />} />
            <Route path="/rewards" element={<RewardsScreen />} />
            <Route path="/rewards/preferences" element={<PreferencesScreen />} />
            <Route path="/rewards/shop" element={<ShopScreen />} />
            <Route path="/rewards/shop/:category" element={<ShopScreen />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/rules" element={<RulesPage />} />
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
        initialSession ?? (demo.member ? { status: "member", kind: "demo" } : undefined)
      }
      initialDropOverride={initialDropOverride ?? demo.drop}
    >
      <SheetProvider>
        <Shell />
      </SheetProvider>
    </AppStateProvider>
  );
}
