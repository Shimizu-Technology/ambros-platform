import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import type { RichTextProps } from "@ambros/rich-text";

type Props = RichTextProps & { "data-testid"?: string };

/**
 * Waits until the page on screen has painted. On a shared promo link the sheet opens along with the
 * Drop, and the renderer would compete with them for a phone's connection. A background tab draws no frames, so it doesn't wait for one.
 */
function afterPaint(): Promise<void> {
  if (document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 100)));
  });
}

/** The stored words without their commonest marks, for when the formatter can't load. Not a parser. */
function plainWords(markdown: string) {
  return markdown
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1")
    .replace(/^#+ |\*\*/gm, "")
    .replace(/(^|[\s(])([_*])([^\s_*][^_*\n]*)\2(?=[\s.,;:!?)]|$)/gm, "$1$3");
}

/**
 * Catches a failed load of the renderer chunk (offline, or a deploy replaced it). Without it the
 * error would reach the root and blank the whole app. The words stay readable. Try again reloads the page: a browser may
 * remember a failed import, and after a deploy the old file is gone for good.
 */
class LoadFailure extends Component<{ text: Props; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={this.props.text.className} data-testid="rich-text-unavailable">
        <p role="alert">We couldn’t load the formatting for this text.</p>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
        <p className="rt-plain">{plainWords(this.props.text.markdown ?? "")}</p>
      </div>
    );
  }
}

/**
 * `@ambros/rich-text`'s RichText, loaded on first use through `load` (a test passes a rejecting
 * one). Until it arrives the stored text, marks and all, is laid out but never seen or read out:
 * it only holds the space. A page that fetches its text first calls `preload` with that fetch, and the two load side by side.
 */
export function createRichText(load: () => Promise<{ RichText: ComponentType<Props> }>) {
  let loading: ReturnType<typeof load> | null = null;
  const start = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null;
      throw error;
    }));
  const MarkdownText = lazy(() =>
    (loading ?? afterPaint().then(start)).then((m) => ({ default: m.RichText })),
  );
  function RichText(props: Props) {
    return (
      <LoadFailure text={props}>
        <Suspense
          fallback={
            <div className="rt-wait" aria-busy="true" data-testid="rich-text-loading">
              <p className="line" role="status">
                Loading…
              </p>
              <div className={props.className} aria-hidden="true">
                {(props.markdown ?? "").split(/\n{2,}/).map((text, i) => (
                  <p key={i}>{text}</p>
                ))}
              </div>
            </div>
          }
        >
          <MarkdownText {...props} />
        </Suspense>
      </LoadFailure>
    );
  }
  RichText.preload = () => {
    // A failure shows when the text renders: it tries once more, then says so.
    start().catch(() => {});
  };
  return RichText;
}

// The markdown renderer is about a fifth of the app bundle and only draws official rules, free
// entry and the legal pages, never the first screen. Loading it on first use keeps it off every
// page's first paint (p3.02, Lighthouse mobile).
export const RichText = createRichText(() => import("@ambros/rich-text"));
