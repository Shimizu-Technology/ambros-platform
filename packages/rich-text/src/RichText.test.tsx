// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { RichText } from "./RichText";
import { containsRawHtml, normalizeLinkInput, safeHref } from "./index";

// The seeded Terms of Use (api/app/models/site_setting.rb), shortened.
const SEED_TERMS = [
  "# Terms of Use",
  "",
  "These unified Terms of Use govern access to the Ambros Inc. corporate web experience.",
  "",
  "## Responsible Beverage Marketing (21+)",
  "",
  "Beverage alcohol content is intended strictly for adults aged 21 and older.",
].join("\n");

function html(node: React.ReactElement) {
  const { container } = render(node);
  return container;
}

describe("RichText", () => {
  afterEach(() => cleanup());

  it("renders stored headings as headings under the page title, never a literal #", () => {
    const root = html(<RichText markdown={SEED_TERMS} />);
    expect(root.querySelector("h2")?.textContent).toBe("Terms of Use");
    expect(root.querySelector("h3")?.textContent).toBe("Responsible Beverage Marketing (21+)");
    expect(root.querySelector("h1")).toBeNull();
    expect(root.textContent).not.toContain("#");
  });

  it("renders bold, italic, both list kinds and safe links", () => {
    const root = html(
      <RichText
        markdown={[
          "Some **bold** and *italic* words.",
          "",
          "- one",
          "- two",
          "",
          "1. first",
          "2. second",
          "",
          "[Careers](/careers), [site](https://ambros.com), [mail](mailto:hr@example.com), [call](tel:+16710000000)",
        ].join("\n")}
      />,
    );
    expect(root.querySelector("strong")?.textContent).toBe("bold");
    expect(root.querySelector("em")?.textContent).toBe("italic");
    expect(root.querySelectorAll("ul > li")).toHaveLength(2);
    expect(root.querySelectorAll("ol > li")).toHaveLength(2);
    const links = Array.from(root.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/careers",
      "https://ambros.com",
      "mailto:hr@example.com",
      "tel:+16710000000",
    ]);
    const external = links[1]!;
    expect(external.getAttribute("target")).toBe("_blank");
    expect(external.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0]!.getAttribute("target")).toBeNull();
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
    "vbscript:msgbox(1)",
    "//evil.example.com",
    "http://insecure.example.com",
    "file:///etc/passwd",
  ])("refuses the link %j and keeps only its words", (href) => {
    const root = html(<RichText markdown={`Click [here](<${href}>) now.`} />);
    expect(root.querySelector("a")).toBeNull();
    expect(root.textContent).toBe("Click here now.");
  });

  it("refuses a javascript: autolink and reference-style link", () => {
    const root = html(
      <RichText markdown={"<javascript:alert(1)> and [ref][x]\n\n[x]: javascript:alert(2)"} />,
    );
    expect(root.querySelector("a")).toBeNull();
  });

  it("never renders raw HTML, including pasted tags and scripts", () => {
    const root = html(
      <RichText
        markdown={
          'Hello <b>there</b> <img src=x onerror="alert(1)"> <a href="javascript:alert(1)">x</a>\n\n<script>alert(1)</script>\n\n<div style="color:red">red</div>'
        }
      />,
    );
    const rendered = root.firstElementChild!;
    expect(rendered.querySelector("b, img, script, div, span, [onerror], [style]")).toBeNull();
    expect(root.querySelector("a")).toBeNull();
    expect(root.innerHTML).not.toMatch(/onerror|<script|javascript:/i);
  });

  it("shows code, quotes, images and tables as plain words only", () => {
    const root = html(
      <RichText
        markdown={
          "Cookie (`cg_age`) here.\n\n> quoted\n\n![alt text](https://example.com/x.png)\n\n```\nblock\n```"
        }
      />,
    );
    expect(root.querySelector("code, pre, blockquote, img")).toBeNull();
    expect(root.textContent).toContain("Cookie (cg_age) here.");
    expect(root.textContent).toContain("quoted");
  });

  it("body text has no headings; short text can render inline with no paragraph", () => {
    const body = html(<RichText preset="body" markdown={"# Big\n\nText"} />);
    expect(body.querySelector("h1, h2, h3")).toBeNull();
    expect(body.textContent).toContain("Big");
    cleanup();

    const short = html(
      <RichText preset="short" inline markdown={"Holiday **hours** this week.\n\n- not a list"} />,
    );
    expect(short.querySelector("p, ul, li")).toBeNull();
    expect(short.querySelector("span > strong")?.textContent).toBe("hours");
    cleanup();

    const twoLines = html(<RichText preset="short" inline markdown={"Line one\n\nLine two"} />);
    // Paragraphs are separated by whitespace (never "Line oneLine two"); the banner shows it as
    // one space.
    expect(twoLines.textContent?.replace(/\s+/g, " ").trim()).toBe("Line one Line two");
  });

  it("can start headings lower inside a section that has its own heading", () => {
    const root = html(<RichText markdown={"# Rules\n\n## Prizes"} topHeading={4} />);
    expect(root.querySelector("h4")?.textContent).toBe("Rules");
    expect(root.querySelector("h5")?.textContent).toBe("Prizes");
    expect(root.querySelector("h2, h3")).toBeNull();
  });

  it("renders very long whitespace in linear time", () => {
    const spaces = " ".repeat(30_000);
    const started = performance.now();
    const root = html(<RichText markdown={`a${spaces}b\n${spaces}\n${spaces}c${spaces}`} />);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(root.textContent).toMatch(/^a\s+b[\s\S]*c\s*$/);
  });

  it("renders none of the HTML5 slash or declaration forms", () => {
    const root = html(
      <RichText
        markdown={
          '<svg/onload=alert(1)> <img/src=x onerror=alert(1)> <a/href="javascript:alert(1)">x</a>\n\n<!DOCTYPE html>\n\n<?xml version="1.0"?>'
        }
      />,
    );
    const rendered = root.firstElementChild!;
    expect(rendered.querySelector("svg, img, a, input, [onload], [onerror]")).toBeNull();
    // At most they show as escaped words; no element or attribute is ever created from them.
    expect(Array.from(rendered.querySelectorAll("*")).map((el) => el.tagName)).toEqual(
      Array.from(rendered.querySelectorAll("*")).map(() => "P"),
    );
  });

  it("never renders a tab-split or short-form https link (it would lose noopener)", () => {
    const root = html(
      <RichText markdown={"[a](<ht\ttps://evil.com>) [b](https:evil.com) [c](https://ok.com)"} />,
    );
    const links = Array.from(root.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://ok.com"]);
    expect(links[0]!.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("renders nothing for an empty or missing value", () => {
    expect(html(<RichText markdown={null} />).textContent).toBe("");
  });
});

describe("safeHref", () => {
  it("allows https, mailto, tel and on-site links only", () => {
    expect(safeHref("https://ambros.com/x")).toBe("https://ambros.com/x");
    expect(safeHref("/careers")).toBe("/careers");
    expect(safeHref("#top")).toBe("#top");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeHref("tel:+16714771826")).toBe("tel:+16714771826");
    for (const bad of [
      "javascript:alert(1)",
      " javascript:alert(1)",
      "\u0001javascript:alert(1)",
      "jav&#x09;ascript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "//evil.com",
      "/\\evil.com",
      "http://x.com",
      "ambros.com",
      "",
      "ht\ttps://evil.com",
      "https://evil\n.com",
      "/careers\u0000",
      "https:evil.com",
      "https:/evil.com",
    ]) {
      expect(safeHref(bad)).toBeNull();
    }
  });
});

describe("normalizeLinkInput", () => {
  it("accepts what people type and stores a safe address", () => {
    expect(normalizeLinkInput("ambros.com/careers")).toEqual({
      ok: true,
      href: "https://ambros.com/careers",
    });
    expect(normalizeLinkInput("hr@example.com")).toEqual({
      ok: true,
      href: "mailto:hr@example.com",
    });
    expect(normalizeLinkInput("671-477-1826")).toEqual({ ok: true, href: "tel:6714771826" });
    expect(normalizeLinkInput("/privacy")).toEqual({ ok: true, href: "/privacy" });
  });

  it("refuses javascript: and other unsafe links with a plain sentence", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "http://x.com", "  "]) {
      const result = normalizeLinkInput(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).not.toMatch(/javascript|protocol|scheme/i);
    }
  });
});

describe("containsRawHtml", () => {
  it("spots tags and comments but not autolinks or comparisons", () => {
    expect(containsRawHtml("a <b>bold</b>")).toBe(true);
    expect(containsRawHtml('<img src="x">')).toBe(true);
    expect(containsRawHtml("<br/>")).toBe(true);
    expect(containsRawHtml("<!-- hidden -->")).toBe(true);
    expect(containsRawHtml("<https://ambros.com>")).toBe(false);
    expect(containsRawHtml("<hr@example.com>")).toBe(false);
    expect(containsRawHtml("ages 1 < 2 and 3 > 2")).toBe(false);
    expect(containsRawHtml("# Terms\n\n**bold**")).toBe(false);
  });

  it.each([
    "<svg/onload=alert(1)>",
    "<img/src=x onerror=alert(1)>",
    "<input/onfocus=alert(1)/autofocus>",
    '<a/href="javascript:alert(1)">x',
    "<!DOCTYPE html>",
    '<?xml version="1.0"?>',
  ])("spots the HTML5 slash and declaration form %j", (value) => {
    expect(containsRawHtml(`Text ${value} more`)).toBe(true);
  });

  it("still accepts autolinks with paths and comparisons", () => {
    expect(containsRawHtml("<https://ambros.com/a/b>")).toBe(false);
    expect(containsRawHtml("<hr@example.com>")).toBe(false);
    expect(containsRawHtml("1 < 2 and 3 > 2")).toBe(false);
  });
});
