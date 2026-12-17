import { recoverFromFailedLoad } from "./recoverLoad";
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
 * the visitor stays on the page they have while recoverLoad.ts takes over.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): LazyPage<P> {
  let loaded: ComponentType<P> | null = null;
  /** The address that last asked for this page. */
  let wantedAt = "";
  const fetchPage = async () => (loaded ??= await load());
  const makeLazy = () =>
    lazy(async () => {
      try {
        return { default: await fetchPage() };
      } catch (error) {
        // React keeps a lazy component's result, so the next visit needs a new one to try again.
        Lazy = makeLazy();
        // A visitor who has moved on since keeps the page they are on now.
        if (window.location.pathname === wantedAt) recoverFromFailedLoad(error);
        return new Promise<never>(() => {});
      }
    }) as unknown as ComponentType<P>;
  let Lazy = makeLazy();

  function Page(props: P) {
    // Picked once per mount: switching from Lazy to the loaded page later would remount it.
    const [Component] = useState<ComponentType<P>>(() => loaded ?? Lazy);
    if (!loaded) wantedAt = window.location.pathname;
    return createElement(Component, props);
  }
  Page.preload = async () => {
    await fetchPage();
  };
  return Page;
}
