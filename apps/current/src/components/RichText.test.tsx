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

  it("shows the plain paragraphs, then the formatted text", async () => {
    render(<RichText markdown={RULES} className="rules" data-testid="rules" />);
    const rules = await screen.findByTestId("rules");
    expect(rules.querySelector("strong")?.textContent).toBe("NO PURCHASE NECESSARY.");
    expect(rules.querySelectorAll("p")).toHaveLength(2);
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
        <Failing markdown={RULES} className="rules" />
      </main>,
    );

    const fallback = await screen.findByTestId("rich-text-unavailable");
    // The rest of the page is still there: the failure stays inside the text block.
    expect(screen.getByRole("heading", { name: "Official rules" })).toBeTruthy();
    expect(fallback.textContent).toContain("Synthetic rules.");
    expect(fallback.textContent).toContain("Second paragraph.");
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
