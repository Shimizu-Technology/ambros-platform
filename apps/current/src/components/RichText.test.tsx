// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichText, createRichText } from "./RichText";

const RULES = "**NO PURCHASE NECESSARY.** Synthetic rules.\n\nSecond paragraph.";

describe("RichText loaded on first use (p3.02)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("says it is loading, then shows the formatted text", async () => {
    render(<RichText markdown={RULES} className="rules" data-testid="rules" />);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(screen.getByText("Second paragraph.").closest('[aria-hidden="true"]')).toBeTruthy();
    const rules = await screen.findByTestId("rules");
    expect(rules.querySelector("strong")?.textContent).toBe("NO PURCHASE NECESSARY.");
    expect(rules.querySelectorAll("p")).toHaveLength(2);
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

  it("keeps the words readable and offers Try again when the renderer chunk fails to load", async () => {
    // React logs the caught error; keep the test output clean.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ reload } as unknown as Location);
    const Failing = createRichText(() => Promise.reject(new Error("chunk load failed")));
    render(
      <main>
        <h1>Official rules</h1>
        <Failing
          markdown={`# Who can enter\n\n${RULES}\n\n- one card\n- one <b>entry</b>\n\n_See_ the [Official Rules](/rules), _section 2_, (_optional_) and snake_case_words.`}
          className="rules"
        />
      </main>,
    );

    const failure = await screen.findByRole("alert");
    // The rest of the page is still there: the failure stays inside the text block.
    expect(screen.getByRole("heading", { name: "Official rules" })).toBeTruthy();
    expect(failure.textContent).toContain("We couldn’t load the formatting for this text.");
    const words = screen.getByTestId("rich-text-unavailable").lastElementChild!;
    expect(words.textContent).toBe(
      "Who can enter\n\nNO PURCHASE NECESSARY. Synthetic rules.\n\nSecond paragraph.\n\n- one card\n- one <b>entry</b>\n\nSee the Official Rules, section 2, (optional) and snake_case_words.",
    );
    // Only the message is announced, not pages of rules.
    expect(failure.contains(words)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lets the sheet paint before it asks for the renderer", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    const load = vi.fn(() => import("@ambros/rich-text"));
    const Text = createRichText(load);
    render(<Text markdown={RULES} className="rules" data-testid="rules" />);
    expect(screen.getByRole("status")).toBeTruthy();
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
