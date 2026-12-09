// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "../App";
import { HomePage } from "./HomePage";
import { AnnouncementBanner } from "../components/AnnouncementBanner";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { ThenNowSplit } from "../components/ThenNowSplit";
import { DEFAULT_SITE_SETTINGS, type PublicMediaAsset } from "../lib/siteSettings";

function media(key: string): PublicMediaAsset {
  return {
    id: key.length,
    object_key: `poc-v1/spec/${key}.jpg`,
    url: `https://media.example.test/poc-v1/spec/${key}.jpg`,
    alt_text: `Synthetic ${key}`,
    license_status: "licensed",
    usage_scope: "open_corporate",
  };
}

const TILE = {
  id: 9,
  object_key: "poc-v1/spec/tile.jpg",
  url: "https://media.example.test/poc-v1/spec/tile.jpg",
  alt_text: "Synthetic tile",
  focal_point: null,
};

describe("HomePage open-page media (p1.13 rework)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders no hero photo when the API says target null, whatever the tile count", () => {
    render(
      <MemoryRouter>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialSettings={{
            ...DEFAULT_SITE_SETTINGS,
            hero_mosaic: { target: null, tiles: [TILE, { ...TILE, id: 10 }] },
          }}
          initialHeroPhoto={{
            url: "https://media.example.test/prerendered.jpg",
            alt: "Prerendered",
          }}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
    expect(screen.getByTestId("mosaic-hero-frame").className).toContain("hero-frame--empty");
  });

  it("keeps the prerendered photo only while the API is loading, then follows the API", async () => {
    let resolveSettings: (value: unknown) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/site_settings")) {
          return new Promise((resolve) => {
            resolveSettings = resolve;
          });
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    render(
      <MemoryRouter>
        <AmbrosAppRoutes
          apiBaseUrl="https://api.example.test"
          reducedMotionOverride
          initialHeroPhoto={{
            url: "https://media.example.test/prerendered.jpg",
            alt: "Prerendered",
          }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mosaic-hero-photo").getAttribute("src")).toBe(
      "https://media.example.test/prerendered.jpg",
    );

    resolveSettings({
      ok: true,
      json: async () => ({
        site_settings: { ...DEFAULT_SITE_SETTINGS, hero_mosaic: { target: null, tiles: [] } },
      }),
    });
    await waitFor(() => {
      expect(screen.queryByTestId("mosaic-hero-photo")).toBeNull();
    });
  });

  it("shows the brands door and team photos only from the API's media slots", () => {
    const { unmount } = render(
      <MemoryRouter>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialSettings={{
            ...DEFAULT_SITE_SETTINGS,
            brands_door_media: media("racks"),
            team_media: media("team"),
          }}
        />
      </MemoryRouter>,
    );
    const door = screen.getByTestId("brands-door");
    expect(door.querySelector("img")?.getAttribute("src")).toBe(media("racks").url);
    expect(screen.getByAltText("Synthetic team")).toBeTruthy();
    unmount();

    render(
      <MemoryRouter>
        <AmbrosAppRoutes skipRemoteFetch />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("brands-door").querySelector("img")).toBeNull();
    expect(screen.getByTestId("brands-door").className).toContain("door--plain");
    expect(screen.queryByAltText("Synthetic team")).toBeNull();
  });

  it("CommunityImpactSection keeps logo marks on the mat and the metric label visible", () => {
    render(
      <MemoryRouter>
        <CommunityImpactSection
          skipRemoteFetch
          initialInitiatives={[
            {
              id: 1,
              slug: "irecycle-guam",
              title: "i*recycle",
              metric_highlight: "11M+ Cans Recycled",
              body: "School recycling program.",
              sort_order: 10,
              media: {
                ...media("irecycle-logo"),
                object_key: "poc-v1/ambros-archive/irecycle-logo.png",
              },
            },
          ]}
        />
      </MemoryRouter>,
    );
    const card = screen.getByTestId("community-card-irecycle-guam");
    expect(card.querySelector("[data-media-presentation] img")).toBeTruthy();
    const metric = card.querySelector(".give-metric")!;
    expect(within(metric as HTMLElement).getByText("Cans Recycled").className).not.toContain(
      "sr-only",
    );
  });

  it("ThenNowSplit drops a queued drag frame so pointer-up keeps the final position", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        frames.push(cb);
        return frames.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    render(
      <ThenNowSplit
        thenLabel="1960s"
        nowLabel="Today"
        thenMedia={null}
        nowMedia={null}
        reducedMotionOverride={false}
      />,
    );
    const slider = screen.getByRole("slider");
    const stage = slider.closest(".ambros-compare") as HTMLDivElement;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 300,
      width: 400,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 200 });
    fireEvent.pointerUp(stage, { pointerId: 2, clientX: 220 });
    // Flushing the frame queued at pointer-down must not restore 50%.
    frames.forEach((cb) => cb(0));
    expect(slider.getAttribute("aria-valuenow")).toBe("55");
  });

  it("keeps the notice link outside the clamped text so a long notice never hides it", () => {
    render(
      <MemoryRouter>
        <AnnouncementBanner
          skipRemoteFetch
          initialAnnouncements={[
            {
              id: 1,
              title: "Holiday hours",
              body: "A very long synthetic notice body. ".repeat(20),
              cta_label: "View Island Hours",
              cta_url: "/oceania",
              branch_id: null,
              branch_slug: null,
              branch_name: null,
              timezone: "Pacific/Guam",
              starts_at: "2020-01-01T00:00:00Z",
              ends_at: null,
            },
          ]}
        />
      </MemoryRouter>,
    );
    const banner = screen.getByTestId("live-announcement-banner");
    const link = within(banner).getByRole("link", { name: "View Island Hours" });
    expect(link.closest(".notice-text")).toBeNull();
    expect(link.className).toContain("notice-cta");
    expect(banner.querySelector(".notice-text")?.textContent).toContain("Island notice");
  });
});

describe("HomePage leadership and captions (p1.14)", () => {
  afterEach(() => cleanup());

  it("shows Leadership today inside the founder story, after the generations row", () => {
    render(
      <MemoryRouter>
        <HomePage
          siteSettings={{
            ...DEFAULT_SITE_SETTINGS,
            team_media: media("team"),
            team_media_caption: "Synthetic team",
          }}
          skipRemoteFetch
          reducedMotionOverride
          initialLeadership={[
            {
              id: 1,
              slug: "synthetic-leader",
              name: "Synthetic Leader",
              title: "General Manager",
              generation_label: null,
              position: 1,
              photo: null,
            },
          ]}
        />
      </MemoryRouter>,
    );
    const story = document.getElementById("story")!;
    const row = within(story).getByTestId("leadership-row");
    const gens = story.querySelector(".gens")!;
    expect(gens.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(row).getByText("Synthetic Leader")).toBeTruthy();

    // The team band prints its short caption, never the photo's alt text.
    const team = document.querySelector(".team")!;
    expect(team.querySelector("figcaption")?.textContent).toBe("Synthetic team");
    expect(team.querySelector("img")?.getAttribute("alt")).toBe(media("team").alt_text);
  });
});
