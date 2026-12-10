// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Dialog } from "./Dialog";

// Phone behaviour of the shared Dialog: the page is pinned before focus moves, the backdrop
// never scrolls, and the iOS keyboard can't hide the field being typed in.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "visualViewport");
});

function fakeViewport(height: number) {
  const target = new EventTarget() as EventTarget & { height: number; offsetTop: number };
  target.height = height;
  target.offsetTop = 0;
  Object.defineProperty(window, "visualViewport", { value: target, configurable: true });
  return target;
}

describe("Dialog on a phone", () => {
  it("pins the page before it moves focus, and focuses without scrolling", () => {
    const seen: { position: string; options: FocusOptions | undefined }[] = [];
    const original = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      seen.push({ position: document.body.style.position, options });
      original.call(this, options);
    });
    render(
      <Dialog open onClose={() => {}} title="Synthetic dialog">
        <p>Body</p>
      </Dialog>,
    );
    expect(seen[0]).toEqual({ position: "fixed", options: { preventScroll: true } });
  });

  it("has a backdrop that never scrolls and closes on tap", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Synthetic dialog">
        <p>Body</p>
      </Dialog>,
    );
    const backdrop = screen.getByTestId("dialog-backdrop");
    expect(backdrop.className).toContain("touch-none");
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("follows the visible area when the keyboard opens, and scrolls the focused field into view", async () => {
    const viewport = fakeViewport(800);
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    render(
      <Dialog open onClose={() => {}} title="Synthetic dialog">
        <label>
          Last field
          <input />
        </label>
      </Dialog>,
    );
    const overlay = screen.getByTestId("dialog-overlay");
    expect(overlay.style.height).toBe("800px");

    // The keyboard takes the bottom 340px.
    act(() => {
      viewport.height = 460;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(overlay.style.height).toBe("460px");

    fireEvent.focus(screen.getByLabelText("Last field"));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    raf.mockRestore();
  });
});
