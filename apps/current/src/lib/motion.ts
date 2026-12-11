import { useEffect, useState } from "react";

/**
 * Motion helpers (slice CG-Motion). Every animation in the app moves only `transform` and
 * `opacity`, and its resting CSS is the end state: under reduced motion the stylesheet drops the
 * animation and the end state is what shows. JS-timed moments (the scan count-up, the winner
 * reveal) check `prefersReducedMotion()` and skip straight to the end.
 */

const QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(QUERY).matches);
}

/** The reduced-motion setting, kept current if the person changes it while the app is open. */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = typeof window === "undefined" ? undefined : window.matchMedia?.(QUERY);
    if (!mq) return;
    const onChange = () => setReduce(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduce;
}

/** A short tap on phones that support it (Android). iOS Safari has no web vibration. */
export function tapHaptic() {
  if (prefersReducedMotion()) return;
  try {
    navigator.vibrate?.(12);
  } catch {
    // Some browsers throw when vibration isn't allowed from this frame; it's only a nicety.
  }
}
