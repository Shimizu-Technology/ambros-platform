import { createElement, lazy, useState, type ComponentType, type ReactNode } from "react";

export interface LazyPage<P> {
  (props: P): ReactNode;
  /** Loads the page chunk, so the page then renders without suspending. */
  preload: () => Promise<void>;
}

/**
 * A page in its own chunk. Once preloaded it renders synchronously, which hydration needs
 * (the prerendered HTML stays up until the chunk is here) and the unit tests rely on. When the
 * chunk can't be fetched during a visit (a new deploy replaced it, or the phone went offline),
 * the browser loads the page it was navigating to from the server instead.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): LazyPage<P> {
  let loaded: ComponentType<P> | null = null;
  const fetchPage = async () => (loaded ??= await load());
  const Lazy = lazy(async () => {
    try {
      return { default: await fetchPage() };
    } catch {
      window.location.reload();
      return new Promise<never>(() => {});
    }
  }) as unknown as ComponentType<P>;

  function Page(props: P) {
    // Picked once per mount: switching from Lazy to the loaded page later would remount it.
    const [Component] = useState<ComponentType<P>>(() => loaded ?? Lazy);
    return createElement(Component, props);
  }
  Page.preload = async () => {
    await fetchPage();
  };
  return Page;
}
