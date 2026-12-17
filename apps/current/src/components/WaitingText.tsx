import { Fragment, type ReactNode } from "react";
import type { RichTextProps } from "@ambros/rich-text";

// What staff text looks like before its formatter (@ambros/rich-text, 38 KB) arrives, and if it
// never does. It reads the few marks our editor saves and draws the same headings, lists and bold
// words, so nobody sees "**" or "[label](url)" and nothing moves when the formatter takes over.
// Links are words only until then. RichText.test.tsx holds it to the formatter's own output.

/** `**bold**` or `*italic*` in `mark` characters; either may hold the other. */
const strong = (m: string, name: string) =>
  String.raw`${m}${m}(?![\s${m}])(?<${name}>(?:\\.|${m}(?!${m}(?!${m}))|[^\\${m}])+?)${m}${m}(?!${m})`;
const em = (m: string, name: string) =>
  String.raw`${m}(?![\s${m}])(?<${name}>(?:\\.|${m}${m}(?:\\.|[^\\${m}])+${m}${m}|[^\\${m}])+?)${m}(?!${m})`;
const ADDRESS = String.raw`\((?<NAME><[^>]*>|(?:[^()\s]|\([^()]*\))*)(?:\s+"[^"]*")?\)`;

const MARKS = new RegExp(
  [
    String.raw`\\(?<literal>[!-/:-@[-\`{-~])`,
    String.raw`(?<br> {2,}\n|\\\n)`,
    String.raw`!\[[^\]]*\]${ADDRESS.replace("NAME", "image")}`,
    String.raw`\[(?<label>(?:\\.|[^\\\]])*)\]${ADDRESS.replace("NAME", "address")}`,
    "`(?<code>[^`]+)`",
    String.raw`(?<entity>&#?\w+;)`,
    String.raw`(?<tag></?[a-z!][^>]*>)`,
    String.raw`(?<word>[^\W_]_+(?=[^\W_]))`, // the "_" in snake_case is not italic
    String.raw`\*\*\*(?![\s*])(?<both>(?:\\.|[^\\*])+)\*\*\*`,
    strong(String.raw`\*`, "bold"),
    em(String.raw`\*`, "italic"),
    strong("_", "bold_"),
    em("_", "italic_"),
  ].join("|"),
  "gis",
);

function decode(entity: string) {
  const el = document.createElement("textarea");
  el.innerHTML = entity;
  return el.value;
}

function inline(text: string, links: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(MARKS)) {
    const g = match.groups!;
    const key = match.index;
    out.push(text.slice(at, key));
    at = key + match[0].length;
    const bold = g.bold ?? g.bold_;
    const italic = g.italic ?? g.italic_ ?? g.both;
    if (g.br) out.push(<br key={key} />);
    else if (g.entity) out.push(decode(g.entity));
    else if (bold) out.push(<strong key={key}>{inline(bold, links)}</strong>);
    else if (italic) {
      const words = inline(italic, links);
      out.push(<em key={key}>{g.both ? <strong>{words}</strong> : words}</em>);
    } else if (g.label !== undefined) {
      const opens = /^<?(https:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(g.address ?? "");
      const words = inline(g.label, links);
      // No address yet: it looks like the link it's about to be, and a tap does nothing.
      out.push(links && opens ? <a key={key}>{words}</a> : <Fragment key={key}>{words}</Fragment>);
    } else out.push(g.literal ?? g.code ?? g.word ?? "");
  }
  out.push(text.slice(at));
  return out;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const ITEM = /^( {0,3}(?:([-*+])|(\d{1,9})([.)]))[ \t]+)(\S.*)$/;

type Options = { preset: RichTextProps["preset"]; top: number; links: boolean };

/** `tight` is a list item with no blank lines, whose words sit in the item without a paragraph. */
function blocks(lines: string[], options: Options, tight = false): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const key = i;
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    const item = RULE.test(line) ? null : ITEM.exec(line);
    if (!line.trim() || RULE.test(line)) {
      i += 1;
    } else if (heading) {
      const level = options.top + (heading[1]!.length > 1 ? 1 : 0);
      const Tag = options.preset === "body" ? "p" : (`h${level}` as "h2");
      out.push(<Tag key={key}>{inline(heading[2]!, options.links)}</Tag>);
      i += 1;
    } else if (item) {
      // Items until a line that is neither an item of this list nor part of the last one.
      const mark = item[2] ?? item[4];
      const items: string[][] = [];
      let loose = false;
      let indent = 0;
      for (; i < lines.length; i += 1) {
        const here = lines[i]!;
        const next = RULE.test(here) ? null : ITEM.exec(here);
        const blankBefore = i > key && !lines[i - 1]!.trim();
        if (
          next &&
          (next[2] ?? next[4]) === mark &&
          (!items.length || /^ */.exec(here)![0].length < indent)
        ) {
          if (blankBefore) loose = true;
          indent = next[1]!.length;
          items.push([next[5]!]);
        } else if (!here.trim()) {
          items.at(-1)!.push("");
        } else if (here.startsWith(" ".repeat(indent))) {
          if (blankBefore) loose = true;
          items.at(-1)!.push(here.slice(indent));
        } else if (!blankBefore && !next && !HEADING.test(here) && !RULE.test(here)) {
          items.at(-1)!.push(here.trimStart());
        } else break;
      }
      const List = item[2] ? "ul" : "ol";
      const start = item[3] && Number(item[3]) !== 1 ? { start: Number(item[3]) } : {};
      out.push(
        <List key={key} {...start}>
          {items.map((own, n) => (
            <li key={n}>{blocks(own, options, !loose)}</li>
          ))}
        </List>,
      );
    } else {
      const text: string[] = [];
      for (; i < lines.length && lines[i]!.trim(); i += 1) {
        const here = lines[i]!;
        if (text.length && (HEADING.test(here) || RULE.test(here) || ITEM.test(here))) break;
        text.push(here.replace(/^ {0,3}>[ \t]?/, "").trimStart());
      }
      const words = inline(text.join("\n").trimEnd(), options.links);
      out.push(tight ? <Fragment key={key}>{words}</Fragment> : <p key={key}>{words}</p>);
    }
  }
  return out;
}

export function WaitingText({
  markdown,
  preset = "full",
  topHeading = 2,
  links = true,
}: Pick<RichTextProps, "markdown" | "preset" | "topHeading"> & { links?: boolean }) {
  const lines = (markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  return <>{blocks(lines, { preset, top: topHeading, links })}</>;
}
