const ignore = () => {};

/**
 * Safari moves a tap that lands on plain text to the nearest link or field within a finger's
 * reach. Text that listens for clicks itself counts as a target, so a tap on its words stays on
 * its words. Use as a ref on text that sits close to links, boxes or buttons.
 */
export function holdTaps(el: HTMLElement | null) {
  // The same listener added twice is still one listener, so re-renders are fine.
  el?.addEventListener("click", ignore);
}
