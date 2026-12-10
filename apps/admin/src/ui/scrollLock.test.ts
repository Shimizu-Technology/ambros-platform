// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { lockScroll, scrollLockCount, unlockScroll } from "./scrollLock";

function setScrollY(y: number) {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
}

afterEach(() => {
  while (scrollLockCount() > 0) unlockScroll();
  setScrollY(0);
  vi.restoreAllMocks();
});

describe("scroll lock", () => {
  it("pins the body where it was (iOS ignores overflow alone) and restores the scroll on the last unlock", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    document.body.style.overflow = "auto";
    setScrollY(640);

    lockScroll(); // the phone menu
    const style = document.body.style;
    expect(style.position).toBe("fixed");
    expect(style.top).toBe("-640px");
    expect(style.width).toBe("100%");
    expect(style.overflow).toBe("hidden");

    // A dialog opened on top, while the pinned page reports scrollY 0.
    setScrollY(0);
    lockScroll();
    unlockScroll(); // the menu closes first: the dialog still holds the page
    expect(style.position).toBe("fixed");
    expect(style.top).toBe("-640px");
    expect(scrollTo).not.toHaveBeenCalled();

    unlockScroll(); // the dialog closes: everything comes back, and so does the scroll
    expect(style.position).toBe("");
    expect(style.top).toBe("");
    expect(style.overflow).toBe("auto");
    expect(scrollTo).toHaveBeenCalledWith(0, 640);
  });

  it("ignores an extra unlock", () => {
    unlockScroll();
    expect(scrollLockCount()).toBe(0);
    lockScroll();
    expect(scrollLockCount()).toBe(1);
  });
});
