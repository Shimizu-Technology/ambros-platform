// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACK_RESTORE_SETTLE_MS, BACK_RESTORE_WAIT_MS, ScrollManager } from "./ScrollManager";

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
const defaultScrollTo = (options: ScrollToOptions) => {
  scrollY = options.top ?? 0;
};
const scrollTo = vi.fn(defaultScrollTo);

// Animation frames are queued and run on demand, so retry loops never recurse.
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
function runFrames(count = 1) {
  for (let i = 0; i < count; i++) {
    const pending = [...frames.values()];
    frames.clear();
    act(() => {
      for (const cb of pending) cb(0);
    });
  }
}

function setDocumentHeight(height: number) {
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: height,
  });
}

let now = 1_000_000;

beforeEach(() => {
  scrollY = 0;
  now = 1_000_000;
  scrollTo.mockReset();
  scrollTo.mockImplementation(defaultScrollTo);
  frames.clear();
  window.sessionStorage.clear();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
  setDocumentHeight(5000);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextFrame++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  cleanup();
  document.querySelectorAll("main[data-test-busy]").forEach((el) => el.remove());
  vi.restoreAllMocks();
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

  it("on Back waits for the list to load instead of landing on a clamped bottom", () => {
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));

    // The list page comes back short and still loading (skeleton, footer).
    const busy = document.createElement("main");
    busy.setAttribute("data-test-busy", "");
    busy.setAttribute("aria-busy", "true");
    document.body.appendChild(busy);
    setDocumentHeight(1200);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    runFrames(5);
    expect(scrollTo).not.toHaveBeenCalled();

    // Tall enough but still busy: keep waiting.
    setDocumentHeight(6000);
    now += 300;
    runFrames(2);
    expect(scrollTo).not.toHaveBeenCalled();

    // Loaded: restore the exact saved position.
    busy.removeAttribute("aria-busy");
    now += 300;
    runFrames(1);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1800 }));

    // A late layout shift (scroll anchoring, an image) is corrected during the settle window.
    scrollY = 2600;
    now += 200;
    runFrames(1);
    expect(scrollY).toBe(1800);
  });

  it("goes to the top, not the footer, when the list never gets tall enough", () => {
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));
    scrollPageTo(400);
    setDocumentHeight(1200);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    runFrames(3);
    expect(scrollTo).not.toHaveBeenCalled();
    now += BACK_RESTORE_WAIT_MS;
    runFrames(1);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));
    expect(frames.size).toBe(0);
  });

  it("stops restoring as soon as the visitor scrolls", () => {
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));
    setDocumentHeight(1200);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    window.dispatchEvent(new Event("touchstart"));
    setDocumentHeight(6000);
    now += 500;
    runFrames(3);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
  });

  it("saves whole pixels from a fractional high-DPI scrollY and restores them", () => {
    renderApp();
    scrollPageTo(1800.6);
    fireEvent.click(screen.getByText("open brand"));
    const saved = JSON.parse(
      window.sessionStorage.getItem("ambros_scroll_positions_v1")!,
    ) as Record<string, number>;
    expect(Object.values(saved)).toContain(1801);
    expect(Object.values(saved).every(Number.isInteger)).toBe(true);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1801 }));
  });

  it("restores at once onto a page that came back 48px shorter, clamped to its bottom", () => {
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));
    // A dismissed notice: the list is 48px shorter than when the visitor left it.
    setDocumentHeight(1800 + window.innerHeight - 48);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1752 }));
  });

  it("goes straight to the top for a saved y of 0, without waiting for the list", () => {
    renderApp();
    scrollPageTo(0);
    fireEvent.click(screen.getByText("open brand"));
    scrollPageTo(500);
    // Even a short, still-loading page: there is nothing to wait for.
    const busy = document.createElement("main");
    busy.setAttribute("data-test-busy", "");
    busy.setAttribute("aria-busy", "true");
    document.body.appendChild(busy);
    setDocumentHeight(900);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText("back"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));
    expect(frames.size).toBe(0);
  });

  it("stops correcting once the settle window has passed", () => {
    renderApp();
    scrollPageTo(1800);
    fireEvent.click(screen.getByText("open brand"));
    fireEvent.click(screen.getByText("back"));
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1800 }));
    now += BACK_RESTORE_SETTLE_MS;
    runFrames(1);
    expect(frames.size).toBe(0);
    scrollTo.mockClear();
    scrollY = 2600;
    runFrames(2);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls to the anchor for a #hash link", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderApp();
    fireEvent.click(screen.getByText("desks"));
    expect(scrollIntoView).toHaveBeenCalled();
  });
});
