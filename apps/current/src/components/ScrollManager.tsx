// Ported from apps/ambros/src/components/ScrollManager.tsx (same behaviour; keep the two in step).
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

const STORAGE_KEY = "current_scroll_positions_v1";
const MAX_ENTRIES = 50;
const RESTORE_WINDOW_MS = 1200;
/** How long Back waits for the list to load before it gives up and stays at the top. */
export const BACK_RESTORE_WAIT_MS = 4000;
/** After the position is restored, how long late layout changes are corrected for. */
export const BACK_RESTORE_SETTLE_MS = 1500;
/** Inputs that mean the visitor has taken over scrolling; restoration stops for good. */
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

function readPositions(): Record<string, number> {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writePositions(positions: Record<string, number>) {
  try {
    const keys = Object.keys(positions);
    if (keys.length > MAX_ENTRIES) {
      for (const key of keys.slice(0, keys.length - MAX_ENTRIES)) delete positions[key];
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Storage can be unavailable (private mode); restoration is best effort.
  }
}

function scrollToY(y: number) {
  try {
    window.scrollTo({ top: y, left: 0, behavior: "instant" as ScrollBehavior });
  } catch {
    // Older engines without ScrollToOptions.
    window.scrollTo(0, y);
  }
}

function savePosition(key: string, y: number) {
  const positions = readPositions();
  positions[key] = y;
  writePositions(positions);
}

/** Scrolls to an in-page anchor, retrying briefly while the target renders. */
function scrollToHash(hash: string): () => void {
  // A printed-QR code fragment is data, not an anchor (it is stripped on load anyway).
  if (hash.startsWith("#code=")) return () => {};
  let id = hash.replace(/^#/, "");
  try {
    id = decodeURIComponent(id);
  } catch {
    // A malformed escape (e.g. "#%E0%A4%A") stays as typed; it simply matches no element.
  }
  const started = Date.now();
  let frame = 0;
  const attempt = () => {
    const target = id ? document.getElementById(id) : null;
    if (target) {
      target.scrollIntoView({ block: "start" });
      return;
    }
    if (Date.now() - started < RESTORE_WINDOW_MS) frame = requestAnimationFrame(attempt);
  };
  attempt();
  return () => cancelAnimationFrame(frame);
}

/** True while any part of the page marks itself as still loading (`aria-busy="true"`). */
function pageIsLoading(): boolean {
  return document.querySelector('main [aria-busy="true"], main[aria-busy="true"]') !== null;
}

/**
 * Pixels of slack when deciding the page is tall enough: subpixel scroll on high-DPI screens,
 * and a page that came back a little shorter (a dismissed island notice is about 48px, an iOS
 * toolbar change similar). Far less than a footer, so it never lands in one.
 */
const TALL_ENOUGH_SLACK_PX = 64;

/**
 * Back/Forward restoration. List pages fetch their content after they mount, so the saved
 * position usually doesn't exist yet on the first frame. Scrolling to a clamped position then
 * would land in the footer, and the browser's scroll anchoring would keep it there as the list
 * grows above it. Instead:
 *  1. wait (without moving) until nothing on the page is `aria-busy` and the document is tall
 *     enough (within the slack above) to reach the saved position, then scroll there;
 *  2. for a short settle window, put the page back on that position whenever late layout
 *     (images, a late banner) moves it;
 *  3. if the page never gets tall enough, go to the top instead of a clamped bottom.
 * Any wheel, touch, pointer or key input hands scrolling back to the visitor at once.
 */
function restorePosition(y: number): () => void {
  let frame = 0;
  let done = false;
  const started = Date.now();
  let reachedAt = 0;

  const stop = () => {
    done = true;
    cancelAnimationFrame(frame);
    for (const type of USER_SCROLL_EVENTS) window.removeEventListener(type, stop, true);
  };
  for (const type of USER_SCROLL_EVENTS) {
    window.addEventListener(type, stop, { capture: true, passive: true });
  }

  const attempt = () => {
    if (done) return;
    const now = Date.now();
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    const tallEnough = maxY >= Math.floor(y) - TALL_ENOUGH_SLACK_PX;
    const target = Math.min(y, Math.max(0, maxY));
    if (!reachedAt) {
      if (tallEnough && !pageIsLoading()) {
        scrollToY(target);
        reachedAt = now;
      } else if (now - started >= BACK_RESTORE_WAIT_MS) {
        // The list never loaded far enough: the top beats a clamped spot in the footer.
        scrollToY(0);
        stop();
        return;
      }
    } else {
      if (now - reachedAt >= BACK_RESTORE_SETTLE_MS) {
        stop();
        return;
      }
      if (tallEnough && Math.abs(window.scrollY - target) > 1) scrollToY(target);
    }
    frame = requestAnimationFrame(attempt);
  };
  attempt();
  return stop;
}

/**
 * App-wide scroll behaviour, mounted once inside the router:
 *  - a forward navigation to a new page (link or button push/replace) starts at the top;
 *  - Back/Forward (POP) restores where the visitor was on that history entry;
 *  - a URL with a #hash scrolls to that anchor;
 *  - filter changes that only touch the query string on the same page never jump.
 */
export function ScrollManager() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef<{ pathname: string; search: string; key: string } | null>(null);

  // The browser's own restoration fights client routing, so the app owns it.
  useEffect(() => {
    if (!("scrollRestoration" in window.history)) return;
    const original = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = original;
    };
  }, []);

  // Remember the position of the entry being shown, so Back can return to it. The latest value
  // is captured synchronously and flushed on cleanup. This is a layout effect declared before
  // the navigation effect below, so on every navigation the old listener is removed and flushed
  // before the new page resets to the top: a scroll event fired by that reset can never
  // overwrite the previous entry with 0.
  useLayoutEffect(() => {
    const key = location.key;
    let frame = 0;
    let pending: number | null = null;
    const flush = () => {
      frame = 0;
      if (pending === null) return;
      savePosition(key, pending);
      pending = null;
    };
    const onScroll = () => {
      // Whole pixels: high-DPI screens report fractional scrollY values.
      pending = Math.round(window.scrollY);
      if (!frame) frame = requestAnimationFrame(flush);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
      flush();
    };
  }, [location.key]);

  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = location;
    if (!prev) {
      // First render: honour a #hash; otherwise leave the browser's initial position alone.
      return location.hash ? scrollToHash(location.hash) : undefined;
    }
    if (prev.key === location.key) return;

    // The event list stays mounted under the sheet, including on Back and Forward.
    if (
      prev.search === location.search &&
      ((prev.pathname === "/events" && location.pathname.startsWith("/events/")) ||
        (prev.pathname.startsWith("/events/") && location.pathname === "/events"))
    )
      return;

    if (navigationType === "POP") {
      // A sheet changes history without moving the underlying page.
      if (prev.pathname === location.pathname && prev.search === location.search) return;
      const y = readPositions()[location.key];
      // Nothing saved, or the visitor was at the top: go there now, with nothing to wait for.
      if (typeof y !== "number" || !Number.isFinite(y) || y <= 0) {
        scrollToY(0);
        return;
      }
      // Content may still be loading: restore once it is ready, never to a clamped bottom.
      return restorePosition(y);
    }

    if (location.hash) return scrollToHash(location.hash);
    // Same page, new query string (filters, search): stay put, and record where this entry
    // sits so Back from a later page returns here even if the visitor never scrolls again.
    // Shop stores its filter in the path instead of a query parameter.
    if (
      prev.pathname === location.pathname ||
      (prev.pathname.startsWith("/rewards/shop/") && location.pathname.startsWith("/rewards/shop/"))
    ) {
      savePosition(location.key, Math.round(window.scrollY));
      return;
    }
    scrollToY(0);
  }, [location, navigationType]);

  return null;
}
