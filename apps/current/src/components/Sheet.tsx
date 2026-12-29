import {
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { APP_PATHS } from "../lib/routes";
import "./Sheet.css";
import { IconClose } from "./Icons";
import { pinnedHeight, revealInSheet, withItsError } from "./sheetScroll";

/**
 * One visible sheet at a time: a bottom sheet on phones (swipe down on the grab bar to dismiss, with a
 * velocity check), a side sheet from 1024px. Escape, the scrim and the close button dismiss it.
 * Focus moves in on open, stays inside while open and returns to the opener on close.
 * It is a dialog over the page, never an age gate, and it never marks the page `inert`.
 */

type TitlePath = (typeof APP_PATHS)[number] | "signin";
type Landing = { parent: "/rewards" | "/" | "/events" } | { eventSlug: string };

interface SheetApi {
  open: (content: ReactNode, label: string, options?: TitlePath | Landing) => void;
  /** A detail sheet can outlive its route. Never use the dialog label as a page title. */
  titlePath?: TitlePath;
  /** Replace the content of the open sheet (next step of a flow). */
  replace: (content: ReactNode, label?: string) => void;
  close: () => void;
  isOpen: boolean;
  /** Landing pages wait for a manually opened sheet to finish closing before taking over. */
  hasLayer: boolean;
}

const SheetContext = createContext<SheetApi | null>(null);

export function useSheet(): SheetApi {
  const api = useContext(SheetContext);
  if (!api) throw new Error("useSheet must be used inside <SheetProvider>");
  return api;
}

const DESKTOP_QUERY = "(min-width: 1024px)";
const FOCUSABLE =
  'a[href], summary, button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Less covered height than this is a browser bar, not a keypad. */
const KEYPAD_MIN_PX = 120;

/** Inputs a tap toggles or presses: scrolling on their focus would move them under the finger. */
const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "file"]);

/** Keep typed fields and keyboard navigation clear of the sticky actions. */
function showFocusedField(body: HTMLElement | null) {
  const field = document.activeElement;
  if (!body || !(field instanceof HTMLElement) || !body.contains(field)) return;
  const dockPart = field.closest(".pfoot, .pagree, .pmsg");
  if (dockPart && getComputedStyle(dockPart).position === "sticky") return;
  // The human check is a third-party frame: focus moving between its own controls never reaches
  // this page, so keep the whole check above the pinned button as soon as focus enters it.
  const check = field.closest<HTMLElement>(".ts");
  if (check) {
    revealInSheet(body, [check]);
    return;
  }
  const typed =
    (field instanceof HTMLInputElement && !NOT_TYPED.has(field.type)) ||
    field instanceof HTMLTextAreaElement ||
    field instanceof HTMLSelectElement;
  if (!typed && !field.matches(":focus-visible")) return;
  const label = field.closest<HTMLElement>("label.check");
  revealInSheet(body, label ? [label, ...withItsError(field)] : withItsError(field));
}

interface Layer {
  content: ReactNode;
  label: string;
  titlePath?: TitlePath;
  key: string;
  opener: WeakRef<HTMLElement> | null;
}

export function SheetProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const panelRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);

  // History carries only a random handle. Keep a bounded set of recent views for Forward.
  // The original elements contain no form input. Live state belongs to the mounted bodies.
  const [views, setViews] = useState(() => new Map<string, Layer[]>());
  const stack = views.get(location.state?.sheet);
  const [dismissing, setDismissing] = useState(false);
  const isOpen = !!stack && !dismissing;
  const state = stack?.at(-1);
  const [last, setLast] = useState<Layer[]>([]);
  // Keep the closing animation and legal detours mounted. A fresh open has a fresh key.
  useLayoutEffect(() => {
    if (stack) setLast(stack);
  }, [stack]);

  const scrollPositions = useRef(new WeakMap<Layer, number>());
  const closing = useRef(false);
  const router = useRef({ location, navigate, stack });
  useLayoutEffect(() => {
    router.current = { location, navigate, stack };
  }, [location, navigate, stack]);

  const close = useCallback(() => {
    if (!router.current.stack || closing.current) return;
    closing.current = true;
    if (router.current.stack.length === 1) setDismissing(true);
    // A typed code may immediately open Join in the same handler. In that case the
    // new view takes the code's slot instead of racing an asynchronous browser Back.
    queueMicrotask(() => {
      if (closing.current) router.current.navigate(-1);
    });
  }, []);

  const push = useCallback((layer: Layer, landing?: Landing) => {
    const { location: route, navigate: go, stack: parents } = router.current;
    const replacing = closing.current;
    closing.current = false;
    setDismissing(false);
    const layers = replacing ? (parents?.slice(0, -1) ?? []) : (parents ?? []);
    if (replacing) layer.opener = parents?.at(-1)?.opener ?? null;
    const { pathname, search, hash } = route;
    const covered = parents?.at(-1);
    if (covered && bodyRef.current) scrollPositions.current.set(covered, bodyRef.current.scrollTop);
    setViews((prev) => {
      const next = new Map(prev);
      next.set(layer.key, [...layers, layer]);
      if (next.size > 50) next.delete(next.keys().next().value!);
      return next;
    });
    // A direct link needs a parent behind it. On reload the history entry
    // already exists, but its in-memory view needs to be reconstructed.
    const reloading = !!route.state?.sheet && !parents;
    if (landing && "parent" in landing && !reloading)
      go({ pathname: landing.parent, search }, { replace: true });
    const path =
      landing && "eventSlug" in landing
        ? `/events/${encodeURIComponent(landing.eventSlug)}`
        : pathname;
    go(
      { pathname: path, search, hash },
      { state: { sheet: layer.key }, replace: replacing || reloading },
    );
  }, []);

  const open = useCallback(
    (content: ReactNode, label: string, options?: TitlePath | Landing) => {
      const titlePath = typeof options === "string" ? options : undefined;
      const landing = typeof options === "object" ? options : undefined;
      // A landing screen can mount again on Back (for example, Scan with a held code).
      // Its automatic prompt must not cover the very same form restored from history.
      const top = router.current.stack?.at(-1);
      if (
        !closing.current &&
        top &&
        isValidElement(top.content) &&
        isValidElement(content) &&
        top.content.type === content.type
      )
        return;
      const layer = {
        content,
        label,
        titlePath,
        key: crypto.randomUUID(),
        opener:
          document.activeElement instanceof HTMLElement
            ? new WeakRef(document.activeElement)
            : null,
      };
      push(layer, landing);
    },
    [push],
  );

  const replace = useCallback((content: ReactNode, label?: string) => {
    const id = router.current.location.state?.sheet;
    const key = crypto.randomUUID();
    setViews((prev) => {
      const layers = prev.get(id);
      const top = layers?.at(-1);
      if (!layers || !top) return prev;
      return new Map(prev).set(id, [
        ...layers.slice(0, -1),
        {
          content,
          key,
          label: label ?? top.label,
          opener: top.opener,
        },
      ]);
    });
  }, []);

  const previous = useRef<Layer[] | undefined>(undefined);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = stack;
    closing.current = false;
    setDismissing(false);
    if (panelRef.current) panelRef.current.style.transform = "";
    const visible = stack?.at(-1);
    if (visible && bodyRef.current) {
      const saved = scrollPositions.current.get(visible);
      if (saved !== undefined) bodyRef.current.scrollTop = saved;
    }
    if (!before || before.length <= (stack?.length ?? 0)) return;
    const back = before[stack?.length ?? 0]?.opener?.deref();
    if (back?.isConnected && back !== document.body) {
      back.focus({ preventScroll: true });
      if (document.activeElement === back) return;
    }
    if (!stack) document.getElementById("main")?.focus({ preventScroll: true });
  }, [stack]);

  // Lock page scroll while open (the sheet body scrolls on its own).
  useEffect(() => {
    document.documentElement.classList.toggle("locked", isOpen);
    return () => document.documentElement.classList.remove("locked");
  }, [isOpen]);

  // Focus the first [data-autofocus] field, else the close button, whenever content changes.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const body = bodyRef.current;
    // Each layer owns its scroller, including while covered by another sheet.
    const target =
      body?.querySelector<HTMLElement>("[data-autofocus]") ??
      panelRef.current?.querySelector<HTMLElement>(".pclose");
    // Never steal focus from a field the person (or a fast test runner) is already typing in:
    // moving focus mid-entry would send their next keystrokes into the wrong field.
    const id = window.setTimeout(() => {
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        panelRef.current?.contains(active) &&
        !active.closest("[hidden]")
      )
        return;
      target?.focus({ preventScroll: true });
    }, 30);
    return () => window.clearTimeout(id);
  }, [isOpen, state?.key]);

  // A flow that moves to its next step inside the same sheet (Join → code, item → pickup)
  // replaces the focused control. When focus has fallen out of the panel that way, move it to
  // the new step's [data-autofocus] field (or the close button) so it never lands on <body>.
  useEffect(() => {
    const body = bodyRef.current;
    if (!isOpen || !body || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        panelRef.current?.contains(active) &&
        !active.closest("[hidden]")
      )
        return;
      const target =
        body.querySelector<HTMLElement>("[data-autofocus]") ??
        panelRef.current?.querySelector<HTMLElement>(".pclose");
      target?.focus({ preventScroll: true });
    });
    observer.observe(body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [isOpen, state?.key]);

  // Keep the sheet inside what the on-screen keypad leaves. Chrome on Android shortens the page;
  // Safari on iPhone lays the keypad over it, which would cover the sheet's bottom button, so the
  // sheet is lifted by the covered height. Either way the field being typed in stays in view.
  useEffect(() => {
    const viewport = window.visualViewport;
    const panel = panelRef.current;
    if (!isOpen || !viewport || !panel) return;
    const clear = () => {
      panel.style.removeProperty("--keypad");
      panel.style.removeProperty("--visible-h");
      delete panel.dataset.keypad;
    };
    const fit = () => {
      // The scrim fills the page, so its bottom edge is where the sheet rests.
      const pageBottom = scrimRef.current?.getBoundingClientRect().bottom ?? 0;
      const covered = pageBottom - (viewport.offsetTop + viewport.height);
      // A small gap is the browser's own bars, and a zoomed page is a pinch: neither is a keypad.
      if (viewport.scale > 1.01 || pageBottom - viewport.height < KEYPAD_MIN_PX) clear();
      else {
        panel.style.setProperty("--keypad", `${Math.max(0, covered)}px`);
        panel.style.setProperty("--visible-h", `${viewport.height}px`);
        panel.dataset.keypad = "";
      }
    };
    const onResize = () => {
      fit();
      showFocusedField(bodyRef.current);
    };
    fit();
    viewport.addEventListener("resize", onResize);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", onResize);
      viewport.removeEventListener("scroll", fit);
      clear();
    };
  }, [isOpen]);

  // Follow wrapping, step changes and the keypad switching the dock to display: contents.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!isOpen || !body || typeof ResizeObserver === "undefined") return;
    const measureDock = () => body.style.setProperty("--dock-height", `${pinnedHeight(body)}px`);
    const observer = new ResizeObserver(() => {
      measureDock();
      showFocusedField(body);
    });
    observer.observe(body);
    const observeDock = () => {
      // Removing a message can leave every surviving dock part the same size.
      measureDock();
      body.querySelectorAll(".pdock, .pagree, .pmsg, .pfoot").forEach((el) => observer.observe(el));
    };
    observeDock();
    const changes = new MutationObserver(observeDock);
    changes.observe(body, { childList: true, subtree: true });
    return () => {
      changes.disconnect();
      observer.disconnect();
    };
  }, [isOpen, state?.key]);

  // Moving between fields with the keypad already up resizes nothing, so check then too. A frame
  // later, after any scrolling the browser does itself; a field already in view stays put.
  useEffect(() => {
    const panel = panelRef.current;
    if (!isOpen || !panel) return;
    let frame = 0;
    const onFocusIn = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => showFocusedField(bodyRef.current));
    };
    panel.addEventListener("focusin", onFocusIn);
    // Focus moving into a third-party frame (the human check) only shows up here as the page
    // losing focus. Then the frame is the active element.
    const onBlur = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // The check's widget may sit in a shadow root: the page then reports its host (a div in
        // the check) as focused, not the frame.
        const active = document.activeElement;
        if (active instanceof HTMLIFrameElement || active?.closest(".ts"))
          showFocusedField(bodyRef.current);
      });
    };
    window.addEventListener("blur", onBlur);
    return () => {
      cancelAnimationFrame(frame);
      panel.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", onBlur);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => !el.closest("[hidden]") && el.getAttribute("aria-hidden") !== "true",
      );
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      // Focus outside the panel (lost to <body> after a step change, or a stray click) comes
      // straight back in: Tab to the first control, Shift+Tab to the last.
      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, close]);

  // Swipe down from the grab bar (phone widths) with a velocity check.
  const drag = useRef({ on: false, y0: 0, t0: 0, dy: 0 });
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!(e.target as HTMLElement).closest(".pgrab")) return;
    if (window.matchMedia?.(DESKTOP_QUERY).matches) return;
    drag.current = { on: true, y0: e.clientY, t0: performance.now(), dy: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.classList.add("dragging");
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d.on) return;
    d.dy = e.clientY - d.y0;
    e.currentTarget.style.transform = `translateY(${d.dy < 0 ? d.dy * 0.15 : d.dy}px)`;
  };
  const onPointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d.on) return;
    d.on = false;
    e.currentTarget.classList.remove("dragging");
    const velocity = d.dy / Math.max(1, performance.now() - d.t0);
    if (d.dy > 140 || velocity > 0.5) close();
    else e.currentTarget.style.transform = "";
  };

  const titlePath = isOpen ? state?.titlePath : undefined;
  const hasLayer = !!stack;
  const api = useMemo<SheetApi>(
    () => ({ open, replace, close, isOpen, hasLayer, titlePath }),
    [open, replace, close, isOpen, hasLayer, titlePath],
  );

  return (
    <SheetContext.Provider value={api}>
      {children}
      <div
        ref={scrimRef}
        className={`scrim${isOpen ? " open" : ""}`}
        onClick={close}
        aria-hidden="true"
        data-testid="sheet-scrim"
      />
      <section
        ref={panelRef}
        className={`panel${isOpen ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        inert={!isOpen}
        aria-hidden={!isOpen}
        aria-label={state?.label ?? "Details"}
        data-testid="sheet"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className="pgrab" aria-hidden="true" data-testid="sheet-grab">
          <span />
        </div>
        <button type="button" className="pclose" onClick={close} aria-label="Close">
          <IconClose />
        </button>
        {(stack ?? last).map((layer, index, layers) => {
          const top = index === layers.length - 1;
          return (
            <div
              key={layer.key}
              ref={top ? bodyRef : undefined}
              onScroll={(event) => {
                if (!event.currentTarget.hidden)
                  scrollPositions.current.set(layer, event.currentTarget.scrollTop);
              }}
              hidden={!top}
              className={top ? "pbody" : undefined}
            >
              {layer.content}
            </div>
          );
        })}
      </section>
    </SheetContext.Provider>
  );
}
