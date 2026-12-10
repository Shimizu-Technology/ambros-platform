// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { RichTextEditor } from "./RichTextEditor";
import {
  editorMarkdown,
  installTextEncoding,
  richTextExtensions,
  type RichTextPreset,
} from "./richTextExtensions";

// The seeded legal text, exactly as api/app/models/site_setting.rb stores it.
const SEED_TERMS = `# Terms of Use

These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

## Responsible Beverage Marketing (21+)

Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

## Tobacco Corporate Information

Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.`;

const SEED_PRIVACY = `# Privacy Policy

Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

## Age Verification Cookies

The Ambros Inc. site has no age verification and sets no age cookie. Current Guam stores its age verification status in a host-only cookie (\`cg_age\`) without retaining your date of birth.`;

const SEED_APPLICANT =
  "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.";

beforeAll(() => {
  // jsdom has no layout: ProseMirror asks for rects when it scrolls the cursor into view.
  const noRects = () => [] as unknown as DOMRectList;
  const zeroRect = () => new DOMRect(0, 0, 0, 0);
  Element.prototype.getClientRects ??= noRects;
  Range.prototype.getClientRects ??= noRects;
  Range.prototype.getBoundingClientRect ??= zeroRect;
  // jsdom has no ClipboardEvent; ProseMirror's pasteHTML only needs the constructor.
  (globalThis as Record<string, unknown>).ClipboardEvent ??= class extends Event {
    clipboardData = null;
  };
});

const editors: Editor[] = [];
function makeEditor(markdown: string, preset: RichTextPreset = "full") {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: richTextExtensions(preset),
    content: markdown,
    contentType: "markdown",
    enableInputRules: false,
    enablePasteRules: false,
  });
  installTextEncoding(editor);
  editors.push(editor);
  return editor;
}

function paste(editor: Editor, html: string) {
  editor.commands.selectAll();
  (editor.view as unknown as { pasteHTML(html: string): void }).pasteHTML(html);
}

afterEach(() => {
  cleanup();
  while (editors.length) editors.pop()!.destroy();
});

describe("rich text editor: stored text", () => {
  it.each([
    ["Terms", SEED_TERMS],
    ["Privacy", SEED_PRIVACY],
    ["Applicant notice", SEED_APPLICANT],
  ])("opens the seeded %s unchanged", (_name, seed) => {
    expect(editorMarkdown(makeEditor(seed))).toBe(seed);
  });

  it("keeps the seed unchanged even after an edit elsewhere (a plain & stays a plain &)", () => {
    const editor = makeEditor(SEED_TERMS);
    editor.commands.focus("end");
    editor.commands.insertContent(" Updated.");
    expect(editorMarkdown(editor)).toBe(`${SEED_TERMS} Updated.`);
  });

  it("round-trips bold, italic, headings, both lists and links: save, reload, identical", () => {
    const editor = makeEditor("");
    editor.chain().insertContent("Big heading").toggleHeading({ level: 1 }).run();
    editor.commands.focus("end");
    editor.commands.enter();
    editor.chain().insertContent("Small heading").toggleHeading({ level: 2 }).run();
    editor.commands.enter();
    editor.chain().setParagraph().toggleBold().insertContent("Bold").toggleBold().run();
    editor
      .chain()
      .insertContent(" and ")
      .toggleItalic()
      .insertContent("italic")
      .toggleItalic()
      .run();
    editor.commands.enter();
    editor.chain().toggleBulletList().insertContent("first point").run();
    editor.commands.enter();
    editor.commands.insertContent("second point");
    editor.commands.enter();
    editor.commands.enter();
    editor.chain().toggleOrderedList().insertContent("step one").run();
    editor.commands.enter();
    editor.commands.enter();
    editor
      .chain()
      .insertContent({
        type: "text",
        text: "Careers",
        marks: [{ type: "link", attrs: { href: "https://ambros.com/careers" } }],
      })
      .run();

    const saved = editorMarkdown(editor);
    expect(saved).toBe(
      [
        "# Big heading",
        "",
        "## Small heading",
        "",
        "**Bold** and *italic*",
        "",
        "- first point",
        "- second point",
        "",
        "1. step one",
        "",
        "[Careers](https://ambros.com/careers)",
      ].join("\n"),
    );
    // Reload: the saved text opens to the same formatting and saves identically.
    expect(editorMarkdown(makeEditor(saved))).toBe(saved);
  });

  it("stores typed < and > as text, never as a tag", () => {
    const editor = makeEditor("");
    // Typed characters (a text node), not pasted HTML.
    editor.commands.insertContent({ type: "text", text: "Use <b>bold</b> and 1 < 2" });
    const saved = editorMarkdown(editor);
    expect(saved).not.toMatch(/<\/?b>/);
    expect(editorMarkdown(makeEditor(saved))).toBe(saved);
    expect(makeEditor(saved).getText()).toBe("Use <b>bold</b> and 1 < 2");
  });
});

describe("rich text editor: pasted Word and web content", () => {
  const WORD = [
    '<p class="MsoTitle"><span style="font-size:28pt;font-family:Calibri;color:#C00000">Holiday notice</span></p>',
    '<h1 style="color:red">Main heading</h1>',
    "<h3>Third level</h3>",
    '<p class="MsoNormal"><b><span style="font-size:20pt">Big red bold</span></b> <u>underlined</u> <s>struck</s> <i>slanted</i> <font face="Comic Sans">font</font> <code>code</code></p>',
    '<p><a href="javascript:alert(1)">bad link</a> <a href="https://ambros.com">good link</a></p>',
    "<table><tr><td>cell one</td><td>cell two</td></tr></table>",
    '<img src="https://example.com/x.png" alt="photo">',
    "<blockquote>quoted</blockquote><pre>preformatted</pre><hr>",
    "<ul><li>list item</li></ul>",
    "<script>alert(1)</script><style>p{color:red}</style>",
  ].join("");

  it("keeps only bold, italic, headings, lists and safe links (full)", () => {
    const editor = makeEditor("start");
    paste(editor, WORD);
    const saved = editorMarkdown(editor);
    expect(saved).toBe(
      [
        "Holiday notice",
        "",
        "# Main heading",
        "",
        "Third level",
        "",
        "**Big red bold** underlined struck *slanted* font code",
        "",
        "bad link [good link](https://ambros.com)",
        "",
        "cell one cell two",
        "",
        "quoted",
        "",
        "preformatted",
        "",
        "- list item",
      ].join("\n"),
    );
    expect(saved).not.toMatch(/<|javascript|alert|color|font-size|`/);
  });

  it("turns pasted headings into plain paragraphs in body text", () => {
    const editor = makeEditor("start", "body");
    paste(editor, "<h1>Title</h1><p><strong>Bold</strong> text</p><ul><li>item</li></ul>");
    expect(editorMarkdown(editor)).toBe("Title\n\n**Bold** text\n\n- item");
  });

  it("keeps short text to plain paragraphs with bold, italic and links", () => {
    const editor = makeEditor("start", "short");
    paste(
      editor,
      '<h1>Title</h1><ul><li><em>item</em></li></ul><p><a href="https://ambros.com">link</a></p>',
    );
    expect(editorMarkdown(editor)).toBe("Title\n\n*item*\n\n[link](https://ambros.com)");
  });
});

describe("rich text editor: links", () => {
  it("removes a stored javascript: link when the text opens, keeping its words", async () => {
    const onChange = vi.fn();
    render(
      <RichTextEditor
        label="Terms of use"
        value={"Read [this](javascript:alert(1)) now."}
        onChange={onChange}
      />,
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls.at(-1)![0]).toBe("Read this now.");
  });

  it("refuses a javascript: address typed in the link box with a plain sentence", async () => {
    const onChange = vi.fn();
    render(<RichTextEditor label="Terms of use" value="Hello" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a link" });
    fireEvent.change(within(dialog).getByLabelText("Web address"), {
      target: { value: "javascript:alert(document.cookie)" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));
    expect(within(dialog).getByText(/That link can't be used/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("adds a link from what people type (ambros.com/careers becomes https)", async () => {
    const onChange = vi.fn();
    render(<RichTextEditor label="Terms of use" value="Hello" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a link" });
    fireEvent.change(within(dialog).getByLabelText("Web address"), {
      target: { value: "ambros.com/careers" },
    });
    fireEvent.change(within(dialog).getByLabelText("Words to show"), {
      target: { value: "our jobs" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChange.mock.calls.at(-1)![0]).toContain("[our jobs](https://ambros.com/careers)");
  });
});

describe("RichTextEditor", () => {
  it("never reports a change just for opening stored text", async () => {
    const onChange = vi.fn();
    render(<RichTextEditor label="Terms of use" value={SEED_TERMS} onChange={onChange} />);
    await screen.findByRole("textbox", { name: "Terms of use" });
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
    // What staff see is the formatting, never the stored symbols.
    const box = screen.getByRole("textbox", { name: "Terms of use" });
    expect(box.querySelector("h1")?.textContent).toBe("Terms of Use");
    expect(box.textContent).not.toContain("#");
  });

  it("shows the preset's labeled buttons as one keyboard toolbar", () => {
    render(<RichTextEditor label="Rules" value="" onChange={() => {}} />);
    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    const names = within(toolbar)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual([
      "Bold",
      "Italic",
      "Heading",
      "Subheading",
      "Bulleted list",
      "Numbered list",
      "Link",
    ]);
    const buttons = within(toolbar).getAllByRole("button");
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    buttons[0]!.focus();
    fireEvent.keyDown(toolbar, { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(toolbar, { key: "End" });
    expect(document.activeElement).toBe(buttons[6]);
    cleanup();

    render(<RichTextEditor label="Story" preset="body" value="" onChange={() => {}} />);
    expect(
      within(screen.getByRole("toolbar"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Bold", "Italic", "Bulleted list", "Numbered list", "Link"]);
    cleanup();

    render(<RichTextEditor label="Message" preset="short" value="" onChange={() => {}} />);
    expect(
      within(screen.getByRole("toolbar"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Bold", "Italic", "Link"]);
  });

  it("marks the active formatting as pressed", async () => {
    render(<RichTextEditor label="Rules" value={"# Title"} onChange={() => {}} />);
    await screen.findByRole("textbox");
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Heading" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Bold" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("loads a new value from outside (Reset) without reporting a change", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <RichTextEditor label="Terms of use" value="First" onChange={onChange} />,
    );
    rerender(<RichTextEditor label="Terms of use" value={"## Second"} onChange={onChange} />);
    await waitFor(() =>
      expect(screen.getByRole("textbox").querySelector("h2")?.textContent).toBe("Second"),
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});
