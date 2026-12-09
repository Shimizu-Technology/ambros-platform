// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollManager } from "./ScrollManager";

function Nav() {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate("/brands/fiji-water")}>
        open brand
      </button>
      <button type="button" onClick={() => navigate("/brands?category=wine")}>
        filter
      </button>
      <button type="button" onClick={() => navigate("/contact#who-to-contact")}>
        desks
      </button>
      <button type="button" onClick={() => navigate("/contact#%E0%A4%A")}>
        bad hash
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        back
      </button>
    </div>
  );
}

function renderApp(initial = "/brands") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <ScrollManager />
      <Nav />
      <Routes>
        <Route path="/brands" element={<p>brands</p>} />
        <Route path="/brands/:slug" element={<p>detail</p>} />
        <Route path="/contact" element={<section id="who-to-contact">desks</section>} />
      </Routes>
    </MemoryRouter>,
  );
}

let scrollY = 0;
const scrollTo = vi.fn((options: ScrollToOptions) => {
  scrollY = options.top ?? 0;
});

beforeEach(() => {
  scrollY = 0;
  scrollTo.mockClear();
  window.sessionStorage.clear();
  vi.stubGlobal("scrollTo", scrollTo);
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 5000,
  });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function scrollPageTo(y: number) {
  scrollY = y;
  act(() => {
    window.dispatchEvent(new Event("scroll"));
  });
}

describe("ScrollManager", () => {
  it("opens a new page at the top and restores the old position on Back", () => {
    renderApp();
    scrollPageTo(1800);

    fireEvent.click(screen.getByText("open brand"));
    expect(screen.getByText("detail")).toBeTruthy();
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));

    scrollPageTo(300);
    fireEvent.click(screen.getByText("back"));
    expect(screen.getByText("brands")).toBeTruthy();
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1800 }));
  });

  it("a scroll event fired by the new page's reset never overwrites the previous entry", () => {
    // Browsers can deliver the reset's scroll event while React is still committing.
    scrollTo.mockImplementation((options: ScrollToOptions) => {
      scrollY = options.top ?? 0;
      window.dispatchEvent(new Event("scroll"));
    });
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));
    expect(scrollY).toBe(0);
    fireEvent.click(screen.getByText("back"));
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1800 }));
  });

  it("keeps the position when only the query string changes on the same page", () => {
    renderApp();
    scrollPageTo(900);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("filter"));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("returns to a filtered list's position after filter → brand → Back, without another scroll", () => {
    renderApp();
    scrollPageTo(900);
    fireEvent.click(screen.getByText("filter"));
    fireEvent.click(screen.getByText("open brand"));
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));
    fireEvent.click(screen.getByText("back"));
    expect(screen.getByText("brands")).toBeTruthy();
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 900 }));
  });

  it("ignores a malformed #hash instead of throwing", () => {
    // The anchor retry loop runs on animation frames; queue them instead of recursing.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    renderApp();
    fireEvent.click(screen.getByText("bad hash"));
    expect(document.getElementById("who-to-contact")).not.toBeNull();
  });

  it("scrolls to the anchor for a #hash link", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderApp();
    fireEvent.click(screen.getByText("desks"));
    expect(scrollIntoView).toHaveBeenCalled();
  });
});
