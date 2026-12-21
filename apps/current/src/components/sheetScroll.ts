import { useLayoutEffect } from "react";

/** The agreement scrolls away when the keypad opens. Only reserve the parts still pinned. */
export function pinnedHeight(body: HTMLElement) {
  let height = 0;
  for (const el of body.querySelectorAll<HTMLElement>(".pmsg, .pagree, .pfoot")) {
    if (getComputedStyle(el).position === "sticky") height += el.getBoundingClientRect().height;
  }
  return height;
}

/**
 * Scrolls a sheet's body (`.pbody`) so the given elements, taken together, sit below its top edge
 * and above whatever is pinned to its bottom. Anything already in view stays put.
 */
export function revealInSheet(body: HTMLElement, els: readonly HTMLElement[]) {
  if (!els.length) return;
  const { top, bottom: end } = body.getBoundingClientRect();
  const bottom = end - pinnedHeight(body);
  const boxes = els.map((el) => el.getBoundingClientRect());
  const first = Math.min(...boxes.map((b) => b.top));
  const last = Math.max(...boxes.map((b) => b.bottom));
  const gap = 8;
  const above = first - gap - top; // negative: hidden above the sheet's top edge
  const below = last + gap - bottom; // positive: hidden behind the pinned footer
  // Too tall to fit: the top (the field) wins, whichever way it has to scroll.
  if (above < 0) body.scrollTop += above;
  else if (below > 0) body.scrollTop += Math.min(below, above);
}

/** A field and, while it's marked invalid, whatever describes it (its error message, a hint). */
export function withItsError(field: HTMLElement): HTMLElement[] {
  if (field.getAttribute("aria-invalid") !== "true") return [field];
  const ids = (field.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  return [field, ...ids.map((id) => document.getElementById(id)).filter((el) => el !== null)];
}

/**
 * For a flow that changes step inside one open sheet: each step starts at its top, not wherever
 * the last one was scrolled to. (A sheet opened or replaced already starts at its top.)
 */
export function useStepStartsAtTop(step: string) {
  useLayoutEffect(() => {
    const body = document.querySelector('[data-testid="sheet"] .pbody');
    if (body) body.scrollTop = 0;
  }, [step]);
}
