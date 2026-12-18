/** The longest `afterFirstScreen` waits for a largest paint before running anyway. */
export const FIRST_SCREEN_FALLBACK_MS = 1000;

const LCP = "largest-contentful-paint";

/**
 * Runs `run` once the screen's content is on the display, so work that nothing on it waits for
 * doesn't compete with it. Call it once the first screen's content has rendered (in an effect).
 * Returns a cancel function.
 *
 * Where the browser reports largest paints, that's the first one for an element inside `content`
 * (the screen, not the header's logo): its stamp is when the frame was presented, which can be a
 * frame or two after the main thread painted it, so an idle or next-paint wait would run too
 * early. Elsewhere it waits for the next paint and an idle moment. Either way
 * `FIRST_SCREEN_FALLBACK_MS` caps the wait: a screen whose content is smaller than what already
 * showed reports no largest paint, and a hidden tab runs no frames.
 */
export function afterFirstScreen(run: () => void, content: () => Element | null): () => void {
  let finished = false;
  const cleanups: (() => void)[] = [];
  const finish = () => {
    if (finished) return;
    finished = true;
    for (const cleanup of cleanups) cleanup();
    run();
  };

  const observes =
    typeof PerformanceObserver !== "undefined" &&
    (PerformanceObserver.supportedEntryTypes ?? []).includes(LCP);
  const fallback = setTimeout(finish, FIRST_SCREEN_FALLBACK_MS);
  cleanups.push(() => clearTimeout(fallback));
  if (observes) {
    const observer = new PerformanceObserver((list) => {
      const region = content();
      const painted = (list.getEntries() as LargestContentfulPaint[]).some(
        (entry) => region !== null && entry.element !== null && region.contains(entry.element),
      );
      if (painted) finish();
    });
    observer.observe({ type: LCP, buffered: true });
    cleanups.push(() => observer.disconnect());
  } else {
    afterNextPaint(finish, cleanups);
  }
  return () => {
    finished = true;
    for (const cleanup of cleanups) cleanup();
  };
}

/** The next frame's paint, then an idle moment. */
function afterNextPaint(done: () => void, cleanups: (() => void)[]) {
  const idle = () => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(done, { timeout: FIRST_SCREEN_FALLBACK_MS });
      cleanups.push(() => window.cancelIdleCallback(id));
    } else {
      const id = setTimeout(done, 0);
      cleanups.push(() => clearTimeout(id));
    }
  };
  if (typeof window.requestAnimationFrame === "function") {
    // A frame callback runs just before the paint; the task after it runs once it has painted.
    const frame = window.requestAnimationFrame(() => {
      const id = setTimeout(idle, 0);
      cleanups.push(() => clearTimeout(id));
    });
    cleanups.push(() => window.cancelAnimationFrame(frame));
  } else {
    const id = setTimeout(idle, 0);
    cleanups.push(() => clearTimeout(id));
  }
}
