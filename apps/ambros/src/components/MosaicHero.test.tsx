// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicHeroMosaic } from "../lib/siteSettings";
import { MosaicHero, MOSAIC_GRID } from "./MosaicHero";

const PHOTO = {
  url: "https://media.example.test/poc-v1/ambros-archive/ambros-front.jpg",
  alt: "The red Ambros headquarters in Harmon, Guam",
  width: 2000,
  height: 1496,
};

const MOSAIC: PublicHeroMosaic = {
  target: null,
  tiles: [
    {
      id: 1,
      object_key: "poc-v1/ambros-mosaic/founder.jpg",
      url: "https://media.example.test/poc-v1/ambros-mosaic/founder.jpg",
      alt_text: "Synthetic founder portrait",
      focal_point: "50% 30%",
    },
    {
      id: 2,
      object_key: "poc-v1/ambros-mosaic/racks.jpg",
      url: "https://media.example.test/poc-v1/ambros-mosaic/racks.jpg",
      alt_text: "Synthetic warehouse racks",
      focal_point: null,
    },
  ],
};

const mediaListeners: Array<() => void> = [];
const mediaState = { reduced: false, phone: false };

function stubMatchMedia({ reduced = false, phone = false } = {}) {
  mediaState.reduced = reduced;
  mediaState.phone = phone;
  mediaListeners.length = 0;
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      get matches() {
        return query.includes("prefers-reduced-motion")
          ? mediaState.reduced
          : query.includes("max-width")
            ? mediaState.phone
            : false;
      },
      media: query,
      addEventListener: vi.fn((_: string, cb: () => void) => mediaListeners.push(cb)),
      removeEventListener: vi.fn(),
    })),
  );
}

function renderHero(props: Partial<Parameters<typeof MosaicHero>[0]> = {}) {
  return render(
    <MemoryRouter>
      <MosaicHero
        eyebrow="Ambros Inc. · Family-owned since 1949"
        headline="Generations serving Micronesia."
        lede="Synthetic support line."
        photo={PHOTO}
        mosaic={MOSAIC}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("MosaicHero settled state", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("stops waiting for the mosaic once it is gone from the page", () => {
    vi.useFakeTimers();
    stubMatchMedia();
    const errors = vi.spyOn(console, "error");
    const { unmount } = renderHero({ mosaic: undefined });
    expect(screen.getByTestId("mosaic-hero").dataset.heroState).toBe("waiting");
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("prints the short caption, keeping the full alt text on the photo", () => {
    stubMatchMedia({ reduced: true });
    renderHero({ caption: "Ambros headquarters · Harmon, Guam" });
    expect(screen.getByTestId("mosaic-hero-caption").textContent).toBe(
      "Ambros headquarters · Harmon, Guam",
    );
    expect(screen.getByTestId("mosaic-hero-photo").getAttribute("alt")).toBe(PHOTO.alt);
  });

  it("prints no caption (never the alt text) when none is set", () => {
    stubMatchMedia({ reduced: true });
    renderHero({ caption: null });
    expect(screen.getByTestId("mosaic-hero-caption").textContent).toBe("");
  });

  it("shows the settled full photo with no tiles and no Play button under reduced motion", () => {
    stubMatchMedia({ reduced: true });
    renderHero({ reducedMotionOverride: true });

    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.getAttribute("data-hero-state")).toBe("settled");
    expect(hero.className).toContain("is-settled");
    expect(hero.className).not.toContain("is-pinned");
    expect(screen.getByTestId("mosaic-hero-photo").getAttribute("src")).toBe(PHOTO.url);
    expect(hero.querySelectorAll(".tile")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Play/i })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Generations serving Micronesia.",
    );
  });

  it("settles on the photo when the API has no open-safe tiles or is unreachable", () => {
    stubMatchMedia();
    renderHero({ mosaic: { target: null, tiles: [] }, reducedMotionOverride: false });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
    cleanup();

    renderHero({ mosaic: null, reducedMotionOverride: false });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
  });

  it("waits briefly for mosaic data, then settles on the photo if it never arrives", () => {
    vi.useFakeTimers();
    stubMatchMedia();
    renderHero({ mosaic: undefined, reducedMotionOverride: false });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("waiting");

    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
  });

  it("builds the scroll-scrubbed mosaic after first paint, with fewer tiles on phones", () => {
    stubMatchMedia({ phone: false });
    const desktop = renderHero({ reducedMotionOverride: false });
    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.getAttribute("data-hero-state")).toBe("running");
    expect(hero.className).toContain("is-pinned");
    const desktopTiles = hero.querySelectorAll(".tile").length;
    expect(desktopTiles).toBe(MOSAIC_GRID.desktop.cols * MOSAIC_GRID.desktop.rows);
    // Every tile uses an API-provided (already read-time filtered) photo.
    const urls = new Set(
      Array.from(hero.querySelectorAll<HTMLElement>(".t-mem")).map(
        (el) => el.style.backgroundImage,
      ),
    );
    for (const url of urls) {
      expect(MOSAIC.tiles.some((tile) => url.includes(tile.url))).toBe(true);
    }
    expect(screen.getByRole("button", { name: /Play/i })).toBeTruthy();
    desktop.unmount();

    stubMatchMedia({ phone: true });
    renderHero({ reducedMotionOverride: false });
    const phoneTiles = screen.getByTestId("mosaic-hero").querySelectorAll(".tile").length;
    expect(phoneTiles).toBe(MOSAIC_GRID.phone.cols * MOSAIC_GRID.phone.rows);
    expect(phoneTiles).toBeLessThan(desktopTiles);
  });

  it("settles to the empty frame when the target photo fails to load (never stuck running)", () => {
    stubMatchMedia();
    renderHero({ reducedMotionOverride: false, photo: { url: PHOTO.url, alt: PHOTO.alt } });
    const hero = screen.getByTestId("mosaic-hero");
    fireEvent.error(screen.getByTestId("mosaic-hero-photo"));
    expect(hero.getAttribute("data-hero-state")).toBe("settled");
    expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
    expect(screen.getByTestId("mosaic-hero-frame").className).toContain("hero-frame--empty");
    expect(screen.queryByRole("button", { name: /Play/i })).toBeNull();
  });

  it("settles when the window becomes shorter than 600px (landscape phone)", () => {
    stubMatchMedia();
    renderHero({ reducedMotionOverride: false });
    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.getAttribute("data-hero-state")).toBe("running");
    const original = window.innerHeight;
    try {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 390 });
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(hero.getAttribute("data-hero-state")).toBe("settled");
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: original });
    }
  });

  it("settles when reduced motion is switched on, even while waiting for data", () => {
    stubMatchMedia();
    renderHero({ mosaic: undefined });
    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.getAttribute("data-hero-state")).toBe("waiting");
    // The photo stays visible while waiting (LCP intact): nothing hides it before tiles mount.
    expect(screen.getByTestId("mosaic-hero-photo").style.opacity).toBe("");
    mediaState.reduced = true;
    act(() => {
      mediaListeners.forEach((cb) => cb());
    });
    expect(hero.getAttribute("data-hero-state")).toBe("settled");
  });

  it("renders no photo at all when there is no target", () => {
    stubMatchMedia();
    renderHero({ photo: null, reducedMotionOverride: false });
    expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
  });

  it("starts the mosaic when the API answers after a prerender with no photo", () => {
    stubMatchMedia();
    const view = renderHero({ photo: null, mosaic: undefined, reducedMotionOverride: false });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("waiting");
    view.rerender(
      <MemoryRouter>
        <MosaicHero
          eyebrow="Ambros Inc. · Family-owned since 1949"
          headline="Generations serving Micronesia."
          lede="Synthetic support line."
          photo={PHOTO}
          mosaic={MOSAIC}
          reducedMotionOverride={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("running");
  });

  it("settles when the target photo goes away while the mosaic is running", () => {
    stubMatchMedia();
    const view = renderHero({ reducedMotionOverride: false });
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("running");
    view.rerender(
      <MemoryRouter>
        <MosaicHero
          eyebrow="Ambros Inc. · Family-owned since 1949"
          headline="Generations serving Micronesia."
          lede="Synthetic support line."
          photo={null}
          mosaic={MOSAIC}
          reducedMotionOverride={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mosaic-hero").getAttribute("data-hero-state")).toBe("settled");
    expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
  });
});
