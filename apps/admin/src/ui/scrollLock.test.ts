// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetScrollPosition, lockScroll, scrollLockCount, unlockScroll } from "./scrollLock";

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

  it("leaves a newly picked screen at its top instead of jumping back", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    setScrollY(500);
    lockScroll();
    unlockScroll({ restoreScroll: false }); // a screen was picked in the menu
    expect(document.body.style.position).toBe("");
    expect(scrollTo).not.toHaveBeenCalled();

    // The next ordinary lock restores again.
    lockScroll();
    setScrollY(0); // a pinned page reports 0
    unlockScroll();
    expect(scrollTo).toHaveBeenCalledWith(0, 500);
  });

  it("forgets the old position after Back or Forward while a dialog holds the page", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    setScrollY(700);
    lockScroll(); // a dialog
    forgetScrollPosition(); // Back
    setScrollY(0);
    unlockScroll(); // the dialog unmounts with the old screen
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
