// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichText as Formatter } from "@ambros/rich-text";
import { RichText, createRichText } from "./RichText";

/** Everything the admin's editor can save, plus a few things typed by hand. */
const STORED: Record<string, string> = {
  headings: "# Who can join\n\nGuam residents 21 and older.\n\n## Points\n\nNo cash value.",
  inline:
    "**NO PURCHASE NECESSARY.** _Template wording._ *Also* ***both***, **bold *and* italic**.",
  links:
    "Read the [Official Rules](/rules) or [the *site*](https://example.com/a_(b)). Not [this](javascript:alert(1)).",
  lists: "Enter by:\n\n- one **code**\n- one card\n\n1. first\n2. second\n\n3) third list",
  nested: "- one\n  - inside\n  - again\n- two\n\n  more of two",
  tightAfterText: "Enter by:\n- one\n- two\nstill two\n\nAfter.",
  wrapped: "One line\nthat wraps.\n\nA hard  \nbreak and\\\nanother.",
  escaped: "5 \\* 3, \\[sic\\], snake_case_name, 2 * 3 * 4, &lt;21&gt; R&D &amp;amp; $5",
  blanks: "Name: ________\n\n---\n\nSigned",
  leftovers: "`code` and <b>tags</b>\n\n> quoted\n\n![alt](https://example.com/x.png)",
  empty: "",
};

/** What a reader sees, and the boxes it sits in: no link targets, no spacing between blocks. */
function shape(el: Element) {
  return el.innerHTML
    .replace(/ (href|target|rel)="[^"]*"/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/> </g, "><")
    .replace(/<br> /g, "<br>")
    .trim();
}

const RULES = "**NO PURCHASE NECESSARY.** Synthetic rules.\n\nSecond paragraph.";

describe("RichText loaded on first use (p3.02)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the plain paragraphs, then the formatted text", async () => {
    render(<RichText markdown={RULES} className="rules" data-testid="rules" />);
    const rules = await screen.findByTestId("rules");
    expect(rules.querySelector("strong")?.textContent).toBe("NO PURCHASE NECESSARY.");
    expect(rules.querySelectorAll("p")).toHaveLength(2);
  });

  it.each(Object.keys(STORED))("while it loads, %s already look the way they will", (name) => {
    const markdown = STORED[name]!;
    const Waiting = createRichText(() => new Promise(() => {}));
    for (const preset of ["full", "body"] as const) {
      const props = { markdown, preset, topHeading: 4 as const, className: "rules" };
      const waiting = render(<Waiting {...props} />).container.firstElementChild!;
      const ready = render(<Formatter {...props} />).container.firstElementChild!;
      expect(shape(waiting)).toBe(shape(ready));
      cleanup();
    }
  });

  it("reads long, unmatched marks quickly", () => {
    const Waiting = createRichText(() => new Promise(() => {}));
    const started = performance.now();
    for (const bit of ["*a ", "_a ", "**a ", "[a", "[a](", "\\", " ", "<a "])
      render(<Waiting markdown={bit.repeat(3000)} />);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("starts the formatter at once when a page asks for it ahead of the text", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
    const load = vi.fn(() => import("@ambros/rich-text"));
    const Text = createRichText(load);
    Text.preload();
    expect(load).toHaveBeenCalledTimes(1);
    render(<Text markdown={RULES} data-testid="rules" />);
    expect(await screen.findByTestId("rules")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed early load", async () => {
    const load = vi
      .fn(() => import("@ambros/rich-text"))
      .mockRejectedValueOnce(new Error("offline"));
    const Text = createRichText(load);
    Text.preload();
    await new Promise((resolve) => setTimeout(resolve, 0));
    render(<Text markdown={RULES} data-testid="rules" />);
    expect(await screen.findByTestId("rules")).toBeTruthy();
  });

  it("keeps the words and offers Reload when the renderer chunk fails to load", async () => {
    // React logs the caught error; keep the test output clean.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ reload } as unknown as Location);
    const Failing = createRichText(() => Promise.reject(new Error("chunk load failed")));
    render(
      <main data-testid="page">
        <h1>Official rules</h1>
        <Failing markdown={`${RULES} See [the rules](/rules).`} className="rules" />
      </main>,
    );

    const fallback = await screen.findByTestId("rich-text-unavailable");
    // The rest of the page is still there: the failure stays inside the text block.
    expect(screen.getByRole("heading", { name: "Official rules" })).toBeTruthy();
    expect(fallback.textContent).toContain("Synthetic rules.");
    expect(fallback.textContent).toContain("Second paragraph.");
    expect(fallback.textContent).not.toContain("**");
    expect(fallback.querySelector("a")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lets the sheet paint before it asks for the renderer", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    const load = vi.fn(() => import("@ambros/rich-text"));
    const Text = createRichText(load);
    render(<Text markdown={RULES} className="rules" data-testid="rules" />);
    expect(screen.getByText("Second paragraph.")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(load).not.toHaveBeenCalled();

    while (frames.length) frames.shift()!(0);
    expect(await screen.findByTestId("rules")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads the renderer in a background tab, which draws no frames", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
    const Text = createRichText(() => import("@ambros/rich-text"));
    render(<Text markdown={RULES} className="rules" data-testid="rules" />);
    expect(await screen.findByTestId("rules")).toBeTruthy();
  });
});
