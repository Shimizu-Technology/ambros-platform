// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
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

function stubMatchMedia({ reduced = false, phone = false } = {}) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion")
        ? reduced
        : query.includes("max-width")
          ? phone
          : false,
      media: query,
      addEventListener: vi.fn(),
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
});
