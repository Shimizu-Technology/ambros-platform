import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { isExternalHref, safeHref } from "./links";

/**
 * Which formatting a field allows (the admin editor offers the same set):
 * - full: bold, italic, heading, subheading, bulleted and numbered lists, links (legal pages, rules)
 * - body: bold, italic, lists, links (stories, descriptions)
 * - short: bold, italic, links in one line of text (announcement messages)
 */
export type RichTextPreset = "full" | "body" | "short";

const INLINE = ["strong", "em", "a", "br"];
const BLOCK = ["p", "ul", "ol", "li"];
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

const ALLOWED: Record<RichTextPreset, string[]> = {
  full: [...INLINE, ...BLOCK, ...HEADINGS],
  body: [...INLINE, ...BLOCK, ...HEADINGS],
  short: [...INLINE, "p"],
};

export interface RichTextProps {
  /** The stored text (markdown). Raw HTML in it is never rendered. */
  markdown: string | null | undefined;
  preset?: RichTextPreset;
  className?: string;
  /**
   * Render without a wrapping block, for text inside a sentence or a one-line banner. Paragraphs
   * become plain inline text (only for the `short` preset).
   */
  inline?: boolean;
  /**
   * The level a stored "#" (Heading) renders at; a "##" (Subheading) renders one level below.
   * Defaults to 2, under the page's own h1. Use 4 inside a section that already has an h3.
   */
  topHeading?: 2 | 3 | 4;
  "data-testid"?: string;
}

type AnchorProps = ComponentPropsWithoutRef<"a"> & { node?: unknown };

function SafeLink({ href, children }: AnchorProps) {
  const safe = safeHref(href);
  // An unsafe or missing address keeps its words but is not a link.
  if (!safe) return <>{children}</>;
  if (isExternalHref(safe)) {
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  return <a href={safe}>{children}</a>;
}

type HeadingTag = "h2" | "h3" | "h4" | "h5" | "p";

function headingAs(level: HeadingTag) {
  return function Heading({ children }: { children?: ReactNode }) {
    const Tag = level;
    return <Tag>{children}</Tag>;
  };
}

function components(preset: RichTextPreset, inline: boolean, top: 2 | 3 | 4): Components {
  // The page owns its h1, so stored headings move down: "#" (Heading) renders at `top` (h2 by
  // default), "##" (Subheading) and anything smaller one level below. Body text has no
  // headings: they read as paragraphs.
  const big: HeadingTag = preset === "full" ? (`h${top}` as HeadingTag) : "p";
  const small: HeadingTag = preset === "full" ? (`h${top + 1}` as HeadingTag) : "p";
  return {
    a: SafeLink,
    h1: headingAs(big),
    h2: headingAs(small),
    h3: headingAs(small),
    h4: headingAs(small),
    h5: headingAs(small),
    h6: headingAs(small),
    // Short text is one line: a stored line break reads as a space, never a <br>.
    ...(preset === "short" ? { br: () => <> </> } : {}),
    ...(inline
      ? {
          p: ({ children }: { children?: ReactNode }) => <>{children}</>,
        }
      : {}),
  };
}

/**
 * Renders stored rich text safely: only the preset's elements, never raw HTML, and only https,
 * mailto, tel and on-site links. Anything else (code, quotes, images, tables) shows as its plain
 * words.
 */
export function RichText({
  markdown,
  preset = "full",
  className,
  inline = false,
  topHeading = 2,
  ...rest
}: RichTextProps) {
  const text = typeof markdown === "string" ? markdown : "";
  const asInline = inline && preset === "short";
  const body = (
    <Markdown
      allowedElements={ALLOWED[preset]}
      unwrapDisallowed
      skipHtml
      urlTransform={(url) => safeHref(url) ?? ""}
      components={components(preset, asInline, topHeading)}
    >
      {text}
    </Markdown>
  );
  if (asInline) {
    return (
      <span className={className} data-testid={rest["data-testid"]}>
        {body}
      </span>
    );
  }
  return (
    <div className={className} data-testid={rest["data-testid"]}>
      {body}
    </div>
  );
}
