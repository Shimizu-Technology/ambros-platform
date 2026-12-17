/**
 * Scrolls a sheet's body (`.pbody`) so the given elements, taken together, sit below its top edge
 * and above whatever is pinned to its bottom. Anything already in view stays put.
 */
export function revealInSheet(body: HTMLElement, els: readonly HTMLElement[]) {
  if (!els.length) return;
  const { top, bottom: end } = body.getBoundingClientRect();
  let bottom = end;
  for (const el of body.querySelectorAll<HTMLElement>(".pmsg, .pagree, .pfoot")) {
    if (getComputedStyle(el).position === "sticky") bottom -= el.offsetHeight;
  }
  const boxes = els.map((el) => el.getBoundingClientRect());
  const first = Math.min(...boxes.map((b) => b.top));
  const last = Math.max(...boxes.map((b) => b.bottom));
  const gap = 8;
  const above = first - gap - top; // negative: hidden above the sheet's top edge
  const below = last + gap - bottom; // positive: hidden behind the pinned footer
  // Too tall to fit: the top (the field) wins.
  if (below > 0) body.scrollTop += Math.min(below, Math.max(above, 0));
  else if (above < 0) body.scrollTop += above;
}

/** A field and, while it's marked invalid, the error message that describes it. */
export function withItsError(field: HTMLElement): HTMLElement[] {
  if (field.getAttribute("aria-invalid") !== "true") return [field];
  const message = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  return message ? [field, message] : [field];
}
