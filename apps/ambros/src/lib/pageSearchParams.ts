import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useHydrated } from "./hydration";

const NONE = new URLSearchParams();

/**
 * useSearchParams for a prerendered page. The build renders the page without a query string, so
 * hydration starts there too and the URL's filters apply right after, on the same elements:
 * text being typed and focus stay put.
 *
 * `ready` is false until the URL's filters apply, so a page doesn't ask the API without them.
 * `latest()` is a copy of the newest parameters to build the next ones from. Two quick filter
 * taps can land before the first one has rendered, and the second must not undo it.
 */
export function usePageSearchParams() {
  const hydrated = useHydrated();
  const [current, setSearchParams] = useSearchParams();
  const newest = useRef(current);
  useEffect(() => {
    newest.current = current;
  }, [current]);

  return {
    ready: hydrated,
    searchParams: hydrated ? current : NONE,
    latest: () => new URLSearchParams(newest.current),
    setSearchParams: (next: URLSearchParams) => {
      newest.current = next;
      setSearchParams(next, { replace: true });
    },
  };
}
