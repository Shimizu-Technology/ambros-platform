// The page stays still while any dialog or the phone menu is open. iOS Safari ignores
// `overflow: hidden` on the body for touch scrolling, so the first lock pins the body in place
// (position: fixed, shifted up by the current scroll) and the last unlock puts everything back,
// including the scroll position. Locks are counted, so a confirm opened over the menu, or a
// dialog that closes after the menu, never unlocks the page early.
const PINNED = ["position", "top", "left", "right", "width", "overflow"] as const;
type Pinned = (typeof PINNED)[number];

let scrollLocks = 0;
let savedY = 0;
let saved: Record<Pinned, string> | null = null;

export function lockScroll() {
  if (scrollLocks === 0) {
    const style = document.body.style;
    savedY = window.scrollY || 0;
    saved = Object.fromEntries(PINNED.map((key) => [key, style[key]])) as Record<Pinned, string>;
    style.position = "fixed";
    style.top = `-${savedY}px`;
    style.left = "0";
    style.right = "0";
    style.width = "100%";
    style.overflow = "hidden";
  }
  scrollLocks += 1;
}

export function unlockScroll() {
  if (scrollLocks === 0) return;
  scrollLocks -= 1;
  if (scrollLocks > 0 || !saved) return;
  const style = document.body.style;
  for (const key of PINNED) style[key] = saved[key];
  saved = null;
  if (window.scrollY !== savedY) window.scrollTo(0, savedY);
}

/** Open locks right now (tests). */
export function scrollLockCount() {
  return scrollLocks;
}
