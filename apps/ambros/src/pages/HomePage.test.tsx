// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AmbrosAppRoutes } from "../App";
import { preloadAllPages } from "./index";
import { HomePage } from "./HomePage";
import { AnnouncementBanner } from "../components/AnnouncementBanner";
import { CommunityImpactSection } from "../components/CommunityImpactSection";
import { ThenNowSplit } from "../components/ThenNowSplit";
import {
  comparisonPhoto,
  DEFAULT_SITE_SETTINGS,
  fetchPublicSiteSettings,
  normalizeCompanyCards,
  type PublicMediaAsset,
} from "../lib/siteSettings";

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

// Pages load as chunks; with them in memory a route renders at once.
beforeAll(preloadAllPages);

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
        thenMedia={comparisonPhoto(media("then"))!}
        nowMedia={comparisonPhoto(media("now"))!}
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

  it("shows Leadership today after the founder portrait without repeating the timeline", () => {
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
              title: "",
              generation_label: "Second generation",
              position: 1,
              photo: null,
            },
          ]}
        />
      </MemoryRouter>,
    );
    const story = document.getElementById("story")!;
    const row = within(story).getByTestId("leadership-row");
    expect(story.querySelector(".gens")).toBeNull();
    expect(
      story.querySelector(".founder")!.compareDocumentPosition(row) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(row).getByText("Synthetic Leader")).toBeTruthy();
    expect(within(row).getByText("Second generation")).toBeTruthy();
    expect(row.querySelector(".lead-title")).toBeNull();

    // The team band prints its short caption, never the photo's alt text.
    const team = document.querySelector(".team")!;
    expect(team.querySelector("figcaption")?.textContent).toBe("Synthetic team");
    expect(team.querySelector("img")?.getAttribute("alt")).toBe(media("team").alt_text);
  });
});

// Slice W2: what staff expect to manage on the homepage comes from data, never from the code.
describe("HomePage from data (W2)", () => {
  afterEach(() => cleanup());

  function renderHome(settings: Partial<typeof DEFAULT_SITE_SETTINGS> = {}) {
    return render(
      <MemoryRouter>
        <HomePage skipRemoteFetch siteSettings={{ ...DEFAULT_SITE_SETTINGS, ...settings }} />
      </MemoryRouter>,
    );
  }

  it.each([
    { then: media("now"), now: media("now") },
    { then: null, now: media("now") },
    { then: { ...media("then"), url: null }, now: media("now") },
    { then: media("then"), now: null },
  ])("omits the entire comparison when a photo is missing (%#)", ({ then, now }) => {
    renderHome({ hero_then_media: then, hero_now_media: now });
    expect(document.getElementById("then-now")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(document.getElementById("road")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Explore the full timeline" }).getAttribute("href"),
    ).toBe("/about#road");
  });

  it("reads the comparison photos from the API like the other open-page photos", async () => {
    const answer = (then: unknown, now: unknown) =>
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          site_settings: { hero_then_media: then, hero_now_media: now, team_media: then },
        }),
      });
    vi.stubGlobal(
      "fetch",
      answer({ ...media("then"), url: "http://media.example.test/a.jpg" }, {}),
    );
    const loose = await fetchPublicSiteSettings("https://api.example.test");
    expect(loose?.hero_then_media).toBeNull();
    expect(loose?.hero_now_media).toBeNull();
    // The same rule as the team photo, whatever the slot.
    expect(loose?.team_media).toBeNull();

    vi.stubGlobal("fetch", answer(media("then"), media("now")));
    const good = await fetchPublicSiteSettings("https://api.example.test");
    expect(good?.hero_then_media).toEqual(media("then"));
    expect(good?.hero_now_media).toEqual(media("now"));
    vi.unstubAllGlobals();
  });

  it("removes the comparison if a saved photo cannot load", () => {
    renderHome({ hero_then_media: media("then"), hero_now_media: media("now") });
    fireEvent.error(screen.getByAltText("Synthetic then"));
    expect(document.getElementById("then-now")).toBeNull();
  });

  it("shows the Then and now heading, line and captions staff saved", () => {
    renderHome({
      hero_then_media: media("then"),
      hero_now_media: media("now"),
      then_now_heading: "Synthetic heading from the admin.",
      then_now_lede: "Synthetic line under the heading.",
      then_caption_title: "Then · Synthetic Road",
      then_caption_text: "Synthetic then caption.",
      now_caption_title: "Now · Synthetic Park",
      now_caption_text: "Synthetic now caption.",
    });
    expect(screen.getByTestId("then-now-heading").textContent).toBe(
      "Synthetic heading from the admin.",
    );
    expect(screen.getByText("Synthetic line under the heading.")).toBeTruthy();
    const captions = screen.getByTestId("then-now-captions").textContent;
    expect(captions).toContain("Then · Synthetic RoadSynthetic then caption.");
    expect(captions).toContain("Now · Synthetic ParkSynthetic now caption.");
    expect(document.body.textContent).not.toContain("Same family. New address.");
  });

  it("shows today's words by default, so nothing changes before staff edit them", () => {
    renderHome({ hero_then_media: media("then"), hero_now_media: media("now") });
    expect(screen.getByTestId("then-now-heading").textContent).toBe("Same family. New address.");
    expect(screen.getByTestId("company-saipan-marpac").textContent).toContain(
      "Saipan, Tinian & Rota · since 1974",
    );
  });

  it("builds the company cards from the saved cards, linking each to its island", () => {
    renderHome({
      company_cards: DEFAULT_SITE_SETTINGS.company_cards.map((card) =>
        card.branch_slug === "palau-shimbros"
          ? {
              ...card,
              name: "Synthetic Palau Co.",
              detail: "Synthetic detail",
              label: "Since 2000",
            }
          : card,
      ),
    });
    const palau = screen.getByTestId("company-palau-shimbros");
    expect(palau.querySelector("h3")?.textContent).toBe("Synthetic Palau Co.");
    expect(palau.textContent).toContain("Synthetic detail");
    expect(palau.textContent).toContain("Since 2000");
    expect(within(palau).getByRole("link").getAttribute("href")).toBe("/oceania/palau-shimbros");
  });

  it("keeps only cards for the four known islands, once each, in their fixed order", () => {
    const [guam, saipan, palau] = DEFAULT_SITE_SETTINGS.company_cards;
    const cards = normalizeCompanyCards([
      palau,
      { branch_slug: "../../admin", name: "Synthetic stray", detail: "", label: "" },
      saipan,
      { ...saipan, name: "Synthetic duplicate" },
      guam,
    ]);
    expect(cards.map((c) => c.branch_slug)).toEqual(["guam-hq", "saipan-marpac", "palau-shimbros"]);
    expect(cards[1]!.name).toBe("MarPac");
    expect(
      normalizeCompanyCards([{ branch_slug: "elsewhere", name: "X", detail: "", label: "" }]),
    ).toEqual(DEFAULT_SITE_SETTINGS.company_cards);
  });

  it("drops repeated dates in the previous homepage copy", () => {
    renderHome({
      hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
      hero_subheadline:
        "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949.",
    });
    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.textContent).toContain(DEFAULT_SITE_SETTINGS.hero_subheadline);
    expect(hero.textContent).not.toContain("since 1949");
  });

  it("keeps a distribution line supplied by staff only once in the hero", () => {
    const line = "We distribute to stores, bars and hotels.";
    renderHome({ hero_subheadline: line });
    expect(screen.getByTestId("mosaic-hero").textContent?.split(line)).toHaveLength(2);
  });

  it("leads with distribution and listed names, followed immediately by the warehouse", () => {
    const names = ["Budweiser", "Bacardi", "Fiji Water", "Huggies", "Ziploc"];
    renderHome({ home_brand_names: names, brands_door_media: media("warehouse") });
    const hero = screen.getByTestId("mosaic-hero");
    expect(hero.textContent).toContain("distribute to stores, bars and hotels");
    expect(within(hero).getByRole("link", { name: "See our brands" }).className).toContain(
      "btn-primary",
    );
    const door = screen.getByTestId("brands-door");
    expect(within(door).getByText(names.join(", "))).toBeTruthy();
    expect(door.textContent).not.toMatch(/distribute to stores|See our brands/);
    expect(
      within(door)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/brands?category=beer",
      "/brands?category=wine",
      "/brands?category=liquor",
      "/brands?category=non-alcoholic",
      "/brands?category=sweets-snacks",
      "/brands?category=specialty-other",
    ]);
    expect(hero.nextElementSibling).toBe(screen.getByTestId("brands-door"));
  });

  it("counts the brands live, separates tobacco, and never shows a stale number", () => {
    renderHome({ brand_count: 112 });
    expect(
      screen.getByRole("heading", { name: "112 brands in six divisions, plus tobacco." }),
    ).toBeTruthy();
    cleanup();

    renderHome({ brand_count: null });
    expect(
      screen.getByRole("heading", { name: "Brands in six divisions, plus tobacco." }),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/97 brands/);
  });

  it("shows the headquarters address and phone from the Guam island, with a tel: link", () => {
    renderHome({
      headquarters: {
        name: "Synthetic Guam HQ",
        address: "Sample address, Harmon\nTamuning, Guam 96913",
        phone: "(671) 000-0100",
        map_url: null,
      },
    });
    expect(screen.getByTestId("home-address").textContent).toBe(
      "Sample address, Harmon\nTamuning, Guam 96913",
    );
    const call = screen.getByTestId("home-phone-link");
    expect(call.textContent).toBe("(671) 000-0100");
    expect(call.getAttribute("href")).toBe("tel:+16710000100");
    cleanup();

    renderHome({ headquarters: null });
    expect(screen.queryByTestId("home-contact-list")).toBeNull();
    expect(document.body.textContent).not.toContain("477-1826");
  });

  it("keeps the portrait on Home and shows the full story and family photo on Our story", () => {
    renderHome({ founder_media: media("founder"), founder_family_media: media("family") });
    expect(screen.getByAltText(media("founder").alt_text).getAttribute("src")).toBe(
      media("founder").url,
    );
    expect(screen.queryByAltText(media("family").alt_text)).toBeNull();
    cleanup();
    render(
      <MemoryRouter initialEntries={["/about"]}>
        <AmbrosAppRoutes
          skipRemoteFetch
          initialSettings={{
            ...DEFAULT_SITE_SETTINGS,
            founder_media: media("founder"),
            founder_family_media: media("family"),
          }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByAltText(media("family").alt_text).getAttribute("src")).toBe(
      media("family").url,
    );
    cleanup();

    render(
      <MemoryRouter>
        <HomePage
          skipRemoteFetch
          siteSettings={DEFAULT_SITE_SETTINGS}
          initialMilestones={[
            {
              id: 1,
              era_slug: "1949-guam-founding",
              year_label: "1949",
              stop_location: "East Hagåtña, Guam",
              title: "Synthetic",
              body: "Synthetic.",
              sort_order: 1,
              media: media("ambrosio-guess"),
            },
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("founder-plate")).toBeTruthy();
    expect(document.getElementById("road")!.textContent).not.toContain("1949");
    expect(screen.queryByText(/500 cases sold out in two days/)).toBeNull();
    expect(screen.getByText("Read the full story").getAttribute("href")).toBe("/about#story");
    expect(document.body.textContent).not.toContain("at the company since.");
    expect(DEFAULT_SITE_SETTINGS.hero_eyebrow).toBe("A Guam family business");
  });
});
