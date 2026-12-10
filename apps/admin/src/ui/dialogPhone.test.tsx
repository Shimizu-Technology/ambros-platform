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
  const target = new EventTarget() as EventTarget & {
    height: number;
    offsetTop: number;
    scale: number;
  };
  target.height = height;
  target.offsetTop = 0;
  target.scale = 1;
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

  it("caps the sheet at the visible height", () => {
    render(
      <Dialog open onClose={() => {}} title="Synthetic dialog">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole("dialog").className).toContain("max-h-[min(92dvh,100%)]");
  });

  it("keeps the sheet above the keyboard: focus comes first on iOS, then the viewport shrinks", () => {
    const viewport = fakeViewport(800);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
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

    // The real order: the field takes focus, then the keyboard opens.
    const field = screen.getByLabelText("Last field");
    field.focus();
    // Focus alone scrolls the field into the sheet (enough where the keyboard doesn't overlay).
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    scrollIntoView.mockClear();
    act(() => {
      viewport.height = 460;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(overlay.style.height).toBe("460px");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.contexts[0]).toBe(field);

    // Panning the visible area moves the overlay with it.
    act(() => {
      viewport.offsetTop = 120;
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(overlay.style.top).toBe("120px");

    // The keyboard closing (growing) doesn't scroll anything.
    scrollIntoView.mockClear();
    act(() => {
      viewport.height = 800;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("leaves the overlay full screen while the page is pinch-zoomed", () => {
    const viewport = fakeViewport(800);
    render(
      <Dialog open onClose={() => {}} title="Synthetic dialog">
        <p>Body</p>
      </Dialog>,
    );
    const overlay = screen.getByTestId("dialog-overlay");
    act(() => {
      viewport.scale = 2;
      viewport.height = 400;
      viewport.offsetTop = 300;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(overlay.style.height).toBe("");
    expect(overlay.style.top).toBe("");
  });

  it("stops following the viewport once it closes", () => {
    const viewport = fakeViewport(800);
    const remove = vi.spyOn(viewport, "removeEventListener");
    const { unmount } = render(
      <Dialog open onClose={() => {}} title="Synthetic dialog">
        <p>Body</p>
      </Dialog>,
    );
    const overlay = screen.getByTestId("dialog-overlay");
    unmount();
    expect(remove.mock.calls.map(([type]) => type).sort()).toEqual(["resize", "scroll"]);
    viewport.height = 300;
    viewport.dispatchEvent(new Event("resize"));
    expect(overlay.style.height).toBe("800px");
  });
});
