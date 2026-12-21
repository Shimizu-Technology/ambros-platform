import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { APP_PATHS } from "../lib/routes";
import { IconClose } from "./Icons";
import { pinnedHeight, revealInSheet, withItsError } from "./sheetScroll";

/**
 * One sheet at a time: a bottom sheet on phones (swipe down on the grab bar to dismiss, with a
 * velocity check), a side sheet from 1024px. Escape, the scrim and the close button dismiss it.
 * Focus moves in on open, stays inside while open and returns to the opener on close.
 * It is a dialog over the page, never an age gate, and it never marks the page `inert`.
 */

type TitlePath = (typeof APP_PATHS)[number];

interface SheetApi {
  open: (content: ReactNode, label: string, titlePath?: TitlePath) => void;
  /** A detail sheet can outlive its route. Never use the dialog label as a page title. */
  titlePath?: TitlePath;
  /** Replace the content of the open sheet (next step of a flow). */
  replace: (content: ReactNode, label?: string) => void;
  close: () => void;
  isOpen: boolean;
}

const SheetContext = createContext<SheetApi | null>(null);

export function useSheet(): SheetApi {
  const api = useContext(SheetContext);
  if (!api) throw new Error("useSheet must be used inside <SheetProvider>");
  return api;
}

const DESKTOP_QUERY = "(min-width: 1024px)";
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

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
  const typed =
    (field instanceof HTMLInputElement && !NOT_TYPED.has(field.type)) ||
    field instanceof HTMLTextAreaElement ||
    field instanceof HTMLSelectElement;
  if (!typed && !field.matches(":focus-visible")) return;
  revealInSheet(body, withItsError(field));
}

export function SheetProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    content: ReactNode;
    label: string;
    titlePath?: TitlePath;
    key: number;
  } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const lastFocus = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const keyRef = useRef(0);

  const close = useCallback(() => {
    setIsOpen(false);
    const panel = panelRef.current;
    if (panel) panel.style.transform = "";
    const back = lastFocus.current;
    lastFocus.current = null;
    // Completing Join replaces its opener with the signed-in view.
    if (back?.isConnected && back !== document.body) {
      back.focus({ preventScroll: true });
      if (document.activeElement === back) return;
    }
    document.getElementById("main")?.focus({ preventScroll: true });
  }, []);

  const open = useCallback((content: ReactNode, label: string, titlePath?: TitlePath) => {
    if (!panelRef.current?.classList.contains("open")) {
      lastFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    keyRef.current += 1;
    setState({ content, label, titlePath, key: keyRef.current });
    setIsOpen(true);
  }, []);

  const replace = useCallback((content: ReactNode, label?: string) => {
    keyRef.current += 1;
    setState((prev) => ({
      content,
      label: label ?? prev?.label ?? "Details",
      key: keyRef.current,
    }));
  }, []);

  // Lock page scroll while open (the sheet body scrolls on its own).
  useEffect(() => {
    document.documentElement.classList.toggle("locked", isOpen);
    return () => document.documentElement.classList.remove("locked");
  }, [isOpen]);

  // Focus the first [data-autofocus] field, else the close button, whenever content changes.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const body = bodyRef.current;
    if (body) body.scrollTop = 0;
    const target =
      body?.querySelector<HTMLElement>("[data-autofocus]") ??
      panelRef.current?.querySelector<HTMLElement>(".pclose");
    // Never steal focus from a field the person (or a fast test runner) is already typing in:
    // moving focus mid-entry would send their next keystrokes into the wrong field.
    const id = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && panelRef.current?.contains(active)) return;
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
      if (active && active !== document.body && panelRef.current?.contains(active)) return;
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
    return () => {
      cancelAnimationFrame(frame);
      panel.removeEventListener("focusin", onFocusIn);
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
  const api = useMemo<SheetApi>(
    () => ({ open, replace, close, isOpen, titlePath }),
    [open, replace, close, isOpen, titlePath],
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
        <div ref={bodyRef} className="pbody" key={state?.key}>
          {state?.content}
        </div>
      </section>
    </SheetContext.Provider>
  );
}
