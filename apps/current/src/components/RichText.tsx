import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import type { RichTextProps } from "@ambros/rich-text";

type Props = RichTextProps & { "data-testid"?: string };

/** The stored text as plain paragraphs: the loading state, and what shows if loading fails. */
function plainParagraphs(markdown: string | null | undefined) {
  return (markdown ?? "")
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((text, i) => <p key={i}>{text}</p>);
}

/**
 * Catches a failed load of the renderer chunk (offline, or a deploy replaced it). Without it the
 * error would reach the root and blank the whole app. The member still gets the words,
 * unformatted, and a way to try again.
 */
class LoadFailure extends Component<
  { markdown: Props["markdown"]; className?: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={this.props.className} role="status" data-testid="rich-text-unavailable">
        {plainParagraphs(this.props.markdown)}
        <p>
          We couldn’t load the formatting for this text.{" "}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </p>
      </div>
    );
  }
}

/**
 * `@ambros/rich-text`'s RichText, loaded on first use through `load` (a test passes a rejecting
 * one). Until it arrives the stored text shows as plain paragraphs, so the sheet or page already
 * has its height and nothing jumps.
 */
export function createRichText(load: () => Promise<{ RichText: ComponentType<Props> }>) {
  const MarkdownText = lazy(() => load().then((m) => ({ default: m.RichText })));
  return function RichText(props: Props) {
    return (
      <LoadFailure markdown={props.markdown} className={props.className}>
        <Suspense
          fallback={
            <div className={props.className} aria-busy="true">
              {plainParagraphs(props.markdown)}
            </div>
          }
        >
          <MarkdownText {...props} />
        </Suspense>
      </LoadFailure>
    );
  };
}

// The markdown renderer is about a fifth of the app bundle and only draws official rules, free
// entry and the legal pages, never the first screen. Loading it on first use keeps it off every
// page's first paint (p3.02, Lighthouse mobile).
export const RichText = createRichText(() => import("@ambros/rich-text"));
