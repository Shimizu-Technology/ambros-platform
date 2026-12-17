/**
 * The prerendered pages show their controls before React can answer them. This records what a
 * visitor does in that gap and replays it, once, when the app is ready. Links aren't recorded:
 * the browser follows them without JavaScript.
 *
 * React listens from the moment hydrateRoot is called and answers taps itself from then on, even
 * while it is still hydrating. So recording stops there (`handOff`), and a control the visitor
 * uses again after that is dropped from the list: the newer tap already did the job.
 */
export interface EarlyInput {
  /** Call right before React takes over the page. */
  handOff(): void;
  /** Call when the whole page is live. */
  replay(): Promise<void>;
}

type Kind = "tap" | "text" | "key" | "drag";

interface Entry {
  kind: Kind;
  el: HTMLElement;
  /** The control's name when it was used; a control that has since changed isn't replayed. */
  name: string;
  run: () => void;
}

interface Drag {
  pointerId: number;
  pointerType: string;
  /** Where the pointer is across the control, 0 to 1. */
  at: number;
  down: boolean;
}

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/** Lets React finish one event before the next, so each handler sees the last one's result. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const nameOf = (el: HTMLElement) => el.getAttribute("aria-label") ?? el.textContent ?? "";

/** Sets a field's text the way typing does, so React's onChange sees it. */
function retype(input: HTMLInputElement, text: string) {
  const caret = document.activeElement === input;
  input.value = "";
  const proto = Object.getPrototypeOf(input) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  if (caret) input.setSelectionRange(text.length, text.length);
}

export function recordEarlyInput(root: HTMLElement): EarlyInput {
  const { pathname } = window.location;
  const listeners = new AbortController();
  let entries: Entry[] = [];
  let recording = true;

  const find = (kind: Kind, el: HTMLElement) =>
    entries.find((entry) => entry.kind === kind && entry.el === el);
  const drop = (kind: Kind, el: HTMLElement) => {
    entries = entries.filter((entry) => entry.kind !== kind || entry.el !== el);
  };
  const closest = (event: Event, selector: string) =>
    event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
  const on = <K extends keyof DocumentEventMap>(
    type: K,
    handle: (event: DocumentEventMap[K]) => void,
  ) =>
    document.addEventListener(type, handle, {
      capture: true,
      signal: listeners.signal,
    });

  // Keyboard activation (Enter, Space) arrives as a click too.
  on("click", (event) => {
    const button = closest(event, "button:not([role=slider])");
    if (!button || !root.contains(button)) return;
    if (!recording) drop("tap", button);
    // Tapping again because nothing happened yet is the same request, not a second one.
    else if (!find("tap", button)) {
      entries.push({
        kind: "tap",
        el: button,
        name: nameOf(button),
        run: () => button.click(),
      });
    }
  });

  on("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !root.contains(input)) return;
    drop("text", input);
    if (!recording) return;
    const text = input.value;
    entries.push({
      kind: "text",
      el: input,
      name: nameOf(input),
      run: () => retype(input, text),
    });
  });

  on("keydown", (event) => {
    const slider = closest(event, "[role=slider]");
    if (!recording || !slider || !root.contains(slider) || !SLIDER_KEYS.has(event.key)) return;
    event.preventDefault();
    const { key, shiftKey } = event;
    // Each press is its own step, so every one is kept.
    entries.push({
      kind: "key",
      el: slider,
      name: nameOf(slider),
      run: () =>
        slider.dispatchEvent(
          new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
        ),
    });
  });

  const drags = new Map<HTMLElement, Drag>();
  const across = (el: HTMLElement, clientX: number) => {
    const { left, width } = el.getBoundingClientRect();
    return width > 0 ? (clientX - left) / width : 0.5;
  };
  on("pointerdown", (event) => {
    const area = closest(event, "[data-drag-area]");
    if (!area || !root.contains(area)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drop("drag", area);
    if (!recording) return;
    const drag: Drag = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      at: across(area, event.clientX),
      down: true,
    };
    drags.set(area, drag);
    entries.push({
      kind: "drag",
      el: area,
      name: nameOf(area),
      run: () => {
        const { left, top, width, height } = area.getBoundingClientRect();
        const init: PointerEventInit = {
          pointerId: drag.pointerId,
          pointerType: drag.pointerType,
          isPrimary: true,
          clientX: left + drag.at * width,
          clientY: top + height / 2,
          bubbles: true,
        };
        area.dispatchEvent(new PointerEvent("pointerdown", init));
        // Still held: the visitor's own next moves carry on from here.
        if (!drag.down) area.dispatchEvent(new PointerEvent("pointerup", init));
      },
    });
  });
  const follow = (event: PointerEvent) => {
    for (const [area, drag] of drags) {
      if (!drag.down || drag.pointerId !== event.pointerId) continue;
      // The browser took the gesture over to scroll the page.
      if (event.type === "pointercancel") drop("drag", area);
      else drag.at = across(area, event.clientX);
      if (event.type !== "pointermove") drag.down = false;
    }
  };
  on("pointermove", follow);
  on("pointerup", follow);
  on("pointercancel", follow);

  // Leaving the page drops everything, so coming Back to it doesn't act on an old tap.
  window.addEventListener("pagehide", () => (entries = []), { signal: listeners.signal });

  return {
    handOff() {
      recording = false;
    },
    async replay() {
      // After the re-render that follows hydration, when handlers see the real URL.
      await nextTask();
      listeners.abort();
      for (let entry = entries.shift(); entry; entry = entries.shift()) {
        const { el, name, run } = entry;
        if (window.location.pathname !== pathname) return;
        if (!root.contains(el) || nameOf(el) !== name || el.matches(":disabled")) continue;
        run();
        await nextTask();
      }
    },
  };
}
