/**
 * The prerendered pages show their controls before React can answer them. Until the whole page is
 * live this owns what a visitor does with those controls: it keeps each action, in order, and away
 * from React. Then `replay` runs them all in one go and steps aside for good. With one owner at a
 * time, and no pause in the replay, newer input can't get in between.
 *
 * Covered: buttons (the menu, the filters), text fields (the brand search) and the then/now
 * slider. Links aren't touched, because the browser follows them without JavaScript.
 */
export interface EarlyInput {
  /** Call once the page is live. `flush` is React's flushSync. */
  replay(flush: (run: () => void) => void): void;
  /** Call if the app can't start, to give the controls back to the browser. */
  stop(): void;
}

type Action =
  | { kind: "tap"; el: HTMLElement }
  | { kind: "text"; el: HTMLInputElement; text: string }
  | { kind: "key"; el: HTMLElement; key: string; shiftKey: boolean }
  | {
      kind: "drag";
      el: HTMLElement;
      pointerId: number;
      pointerType: string;
      at: number;
      held: boolean;
    };

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

const nameOf = (el: HTMLElement) => el.getAttribute("aria-label") ?? el.textContent;

/** How far across the control the pointer is, 0 to 1. */
function across(el: HTMLElement, clientX: number) {
  const { left, width } = el.getBoundingClientRect();
  return width > 0 ? (clientX - left) / width : 0.5;
}

/** Sends one action to React as the browser event it was. */
function perform(action: Action) {
  const { el } = action;
  if (action.kind === "tap") {
    el.click();
  } else if (action.kind === "text") {
    const input = action.el;
    // React skips onChange when the text matches what it last saw, so let it see something else
    // first; the prototype's setter then changes the text without telling it.
    input.value = `${action.text} `;
    const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!;
    set!.call(input, action.text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  } else if (action.kind === "key") {
    const { key, shiftKey } = action;
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
    );
  } else {
    const { left, top, width, height } = el.getBoundingClientRect();
    const { pointerId, pointerType, at, held } = action;
    const init: PointerEventInit = {
      pointerId,
      pointerType,
      isPrimary: true,
      clientX: left + at * width,
      clientY: top + height / 2,
      bubbles: true,
    };
    el.dispatchEvent(new PointerEvent("pointerdown", init));
    // A finger still down carries on from here; a lifted one leaves the slider where it ended.
    if (!held) el.dispatchEvent(new PointerEvent("pointerup", init));
  }
}

export function recordEarlyInput(root: HTMLElement): EarlyInput {
  const { pathname } = window.location;
  const listeners = new AbortController();
  const { signal } = listeners;
  let log: { action: Action; name: string | null }[] = [];
  /** Where the caret was in the text typed last. Hydrating the field and the replay both move it. */
  let caret: { el: HTMLInputElement; text: string; at: [number | null, number | null] } | null =
    null;
  const noteCaret = (el: HTMLInputElement) => {
    caret = { el, text: el.value, at: [el.selectionStart, el.selectionEnd] };
  };

  const control = (event: Event, selector: string) => {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
    return el && root.contains(el) ? el : null;
  };
  /** Listens ahead of React and keeps every event `record` returns true for. */
  const own = <K extends keyof DocumentEventMap>(
    type: K,
    record: (event: DocumentEventMap[K]) => boolean,
  ) =>
    document.addEventListener(
      type,
      (event) => {
        if (record(event)) event.stopImmediatePropagation();
      },
      { capture: true, signal },
    );
  /** Trying again because nothing happened yet is the same request, so a repeat replaces it. */
  const keep = (action: Action) => {
    const last = log.at(-1)?.action;
    if (action.kind !== "key" && last?.kind === action.kind && last.el === action.el) log.pop();
    log.push({ action, name: nameOf(action.el) });
    return true;
  };

  // Enter and Space on a button arrive as a click too.
  own("click", (event) => {
    const el = control(event, "button:not([role=slider])");
    return el !== null && keep({ kind: "tap", el });
  });
  own("input", (event) => {
    const el = control(event, "input");
    if (!(el instanceof HTMLInputElement)) return false;
    noteCaret(el);
    return keep({ kind: "text", el, text: el.value });
  });
  // React empties the field when it hydrates it; that isn't the visitor moving the caret.
  document.addEventListener(
    "selectionchange",
    () => {
      if (caret && caret.el.value === caret.text) noteCaret(caret.el);
    },
    { signal },
  );
  own("keydown", (event) => {
    const el = control(event, "[role=slider]");
    if (!el || !SLIDER_KEYS.has(event.key)) return false;
    event.preventDefault();
    return keep({ kind: "key", el, key: event.key, shiftKey: event.shiftKey });
  });
  own("pointerdown", (event) => {
    const el = control(event, "[data-drag-area]");
    if (!el || (event.pointerType === "mouse" && event.button !== 0)) return false;
    const { pointerId, pointerType, clientX } = event;
    return keep({ kind: "drag", el, pointerId, pointerType, at: across(el, clientX), held: true });
  });
  const follow = (event: PointerEvent) => {
    const entry = log.find(
      ({ action: a }) => a.kind === "drag" && a.held && a.pointerId === event.pointerId,
    );
    if (entry?.action.kind !== "drag") return false;
    log = log.filter((other) => other !== entry);
    // Cancelled: the browser took the gesture over to scroll the page.
    if (event.type === "pointercancel") return true;
    entry.action.at = across(entry.action.el, event.clientX);
    entry.action.held = event.type === "pointermove";
    // It is now the newest action, after any key pressed during the drag.
    log.push(entry);
    return true;
  };
  own("pointermove", follow);
  own("pointerup", follow);
  own("pointercancel", follow);

  // Leaving the page drops everything, so coming Back to it doesn't act on an old tap.
  window.addEventListener("pagehide", () => (log = []), { signal });

  return {
    stop: () => listeners.abort(),
    replay(flush) {
      listeners.abort();
      // Checked before the first action, because an action may rename its own control (Menu, Close).
      const actions = log.filter(({ action, name }) => nameOf(action.el) === name);
      log = [];
      for (const { action } of actions) {
        if (window.location.pathname !== pathname) return;
        if (!root.contains(action.el) || action.el.matches(":disabled")) continue;
        flush(() => perform(action));
      }
      if (caret && document.activeElement === caret.el && caret.el.value === caret.text) {
        caret.el.setSelectionRange(...caret.at);
      }
    },
  };
}
