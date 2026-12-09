import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

const STORAGE_KEY = "ambros_scroll_positions_v1";
const MAX_ENTRIES = 50;
const RESTORE_WINDOW_MS = 1200;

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
  const previous = useRef<{ pathname: string; key: string } | null>(null);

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
      pending = window.scrollY;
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
    previous.current = { pathname: location.pathname, key: location.key };
    if (!prev) {
      // First render: honour a #hash; otherwise leave the browser's initial position alone.
      return location.hash ? scrollToHash(location.hash) : undefined;
    }
    if (prev.key === location.key) return;

    if (navigationType === "POP") {
      const y = readPositions()[location.key];
      if (typeof y !== "number") {
        scrollToY(0);
        return;
      }
      // Content may still be loading; keep trying until the page is tall enough.
      const started = Date.now();
      let frame = 0;
      const attempt = () => {
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        scrollToY(Math.min(y, Math.max(0, maxY)));
        if (maxY < y && Date.now() - started < RESTORE_WINDOW_MS) {
          frame = requestAnimationFrame(attempt);
        }
      };
      attempt();
      return () => cancelAnimationFrame(frame);
    }

    if (location.hash) return scrollToHash(location.hash);
    // Same page, new query string (filters, search): stay put, and record where this entry
    // sits so Back from a later page returns here even if the visitor never scrolls again.
    if (prev.pathname === location.pathname) {
      savePosition(location.key, window.scrollY);
      return;
    }
    scrollToY(0);
  }, [location.key, location.pathname, location.hash, navigationType]);

  return null;
}
