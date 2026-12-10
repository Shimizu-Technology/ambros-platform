// The page stays locked while any dialog or the phone menu is open: the first to open saves the
// page's own overflow and the last to close restores it, whatever order they close in.
let scrollLocks = 0;
let savedOverflow = "";

export function lockScroll() {
  if (scrollLocks === 0) savedOverflow = document.body.style.overflow;
  scrollLocks += 1;
  document.body.style.overflow = "hidden";
}

export function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
}
