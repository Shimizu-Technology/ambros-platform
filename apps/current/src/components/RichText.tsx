import { Suspense, lazy } from "react";
import type { RichTextProps } from "@ambros/rich-text";

// The markdown renderer is about a fifth of the app bundle and only draws official rules, free
// entry and the legal pages, never the first screen. Loading it on first use keeps it off every
// page's first paint (p3.02, Lighthouse mobile).
const MarkdownText = lazy(() => import("@ambros/rich-text").then((m) => ({ default: m.RichText })));

/**
 * `@ambros/rich-text`'s RichText, loaded on first use. Until it arrives the stored text shows as
 * plain paragraphs, so the sheet or page already has its height and nothing jumps.
 */
export function RichText(props: RichTextProps & { "data-testid"?: string }) {
  const paragraphs = (props.markdown ?? "").split(/\n{2,}/).filter((p) => p.trim());
  return (
    <Suspense
      fallback={
        <div className={props.className} aria-busy="true">
          {paragraphs.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </div>
      }
    >
      <MarkdownText {...props} />
    </Suspense>
  );
}
