// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { HeritageRoadTimeline } from "./HeritageRoadTimeline";

function stop(
  id: number,
  era_slug: string,
  year_label: string,
  stop_location: string,
  extra: Partial<PublicHistoryMilestone> = {},
): PublicHistoryMilestone {
  return {
    id,
    era_slug,
    year_label,
    stop_location,
    title: `Synthetic ${year_label} stop`,
    body: "Synthetic body.",
    sort_order: id * 10,
    media: null,
    ...extra,
  };
}

const PHOTO = {
  id: 77,
  object_key: "poc-v1/ambros-mosaic/synthetic-stop.jpg",
  url: "https://media.ambros-e2e.invalid/poc-v1/ambros-mosaic/synthetic-stop.jpg",
  alt_text: "Synthetic milestone photo",
  license_status: "needs_rights" as const,
  usage_scope: "archival_corporate" as const,
};

const ROAD: PublicHistoryMilestone[] = [
  stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam", {
    photo: PHOTO,
    map_stop: "east_hagatna",
  }),
  stop(2, "1974-marpac-saipan", "1974", "Saipan, CNMI", {
    map_stop: "saipan",
    facts: ["Synthetic fact one.", "Synthetic fact two.", "Synthetic fact three."],
  }),
  stop(3, "1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)", { map_stop: "micronesia" }),
  stop(4, "1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam", { map_stop: "anigua" }),
  stop(5, "1990-shimbros-palau", "1990", "Malakal, Koror, Palau", { map_stop: "palau" }),
  stop(6, "2014-harmon-hq-and-sopac", "2014", "Harmon, Guam & Pago Pago, AS", {
    map_stop: "harmon_american_samoa",
  }),
  stop(7, "2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs", {
    map_stop: "all_islands",
  }),
];

const EXPECTED: [string, string, string][] = [
  ["guam", "guam", "guam"],
  ["saipan", "saipan", "oceania"],
  ["export", "micronesia", "oceania"],
  ["guam", "guam", "guam"],
  ["palau", "palau", "oceania"],
  ["samoa", "samoa", "oceania"],
  ["today", "region", "oceania"],
];

function mapState() {
  const map = screen.getByTestId("heritage-journey-map");
  return [
    map.getAttribute("data-journey-kind"),
    map.getAttribute("data-journey-view"),
    map.getAttribute("data-journey-layer"),
  ];
}

afterEach(cleanup);

describe("Heritage road Oceania journey", () => {
  it("lands each stop on its view stepping forward and backward (cut under reduced motion)", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    expect(mapState()).toEqual(EXPECTED[0]);

    const next = screen.getByRole("button", { name: "Next milestone" });
    const prev = screen.getByRole("button", { name: "Previous milestone" });
    for (let i = 1; i < ROAD.length; i += 1) {
      fireEvent.click(next);
      expect(mapState(), `forward to ${ROAD[i]!.year_label}`).toEqual(EXPECTED[i]);
      expect(screen.getByTestId("heritage-journey-map").getAttribute("data-journey-settled")).toBe(
        "true",
      );
    }
    for (let i = ROAD.length - 2; i >= 0; i -= 1) {
      fireEvent.click(prev);
      expect(mapState(), `back to ${ROAD[i]!.year_label}`).toEqual(EXPECTED[i]);
    }
  });

  it("supports taps, keyboard arrows, Home/End and the island pills", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    fireEvent.click(screen.getByRole("tab", { name: /1990/ }));
    expect(mapState()).toEqual(EXPECTED[4]);

    const tab = screen.getByRole("tab", { name: /1990/ });
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    expect(mapState()).toEqual(EXPECTED[5]);
    fireEvent.keyDown(screen.getByRole("tab", { name: /2014/ }), { key: "End" });
    expect(mapState()).toEqual(EXPECTED[6]);
    fireEvent.keyDown(screen.getByRole("tab", { name: /2023/ }), { key: "Home" });
    expect(mapState()).toEqual(EXPECTED[0]);

    fireEvent.click(
      within(screen.getByTestId("oceania-pills")).getByRole("button", { name: /Saipan/ }),
    );
    expect(mapState()).toEqual(EXPECTED[1]);
  });

  it("labels only the stop's own islands and keeps the hidden layer inert", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    fireEvent.click(screen.getByRole("tab", { name: /1977/ }));
    const labels = screen.getByTestId("oceania-labels");
    expect(
      Array.from(labels.querySelectorAll("[data-place]")).map((el) =>
        el.getAttribute("data-place"),
      ),
    ).toEqual(["guam", "yap", "chuuk", "pohnpei", "kosrae", "majuro"]);
    expect(screen.getByTestId("oceania-journey").hasAttribute("inert")).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: /2014/ }));
    expect(
      Array.from(screen.getByTestId("oceania-labels").querySelectorAll("[data-place]")).map((el) =>
        el.getAttribute("data-place"),
      ),
    ).toEqual(["tafuna"]);
    expect(screen.getByTestId("oceania-map-svg").getAttribute("aria-label")).toMatch(/Tafuna/);
    expect(screen.getByTestId("oceania-journey").textContent).toMatch(/TIGER\/Line/);
    expect(screen.getByTestId("oceania-journey").textContent).toMatch(/Natural Earth/);

    fireEvent.click(screen.getByRole("tab", { name: /1984/ }));
    expect(screen.getByTestId("oceania-journey").hasAttribute("inert")).toBe(true);
  });

  it("lets the 2014 stop show Harmon on the Guam map or SoPac on Tutuila", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    // The Harmon pin on the Guam map leads to the Guam view of the 2014 stop.
    const pins = document.querySelectorAll("[data-testid=guam-village-route-map] g.cursor-pointer");
    fireEvent.click(pins[pins.length - 1]!);
    expect(mapState()).toEqual(["guam", "guam", "guam"]);
    expect(screen.getByRole("tab", { name: /2014/ }).getAttribute("aria-selected")).toBe("true");

    const views = screen.getByRole("group", { name: "Map view for this stop" });
    fireEvent.click(within(views).getByRole("button", { name: "American Samoa" }));
    expect(mapState()).toEqual(["samoa", "samoa", "oceania"]);
    fireEvent.click(within(views).getByRole("button", { name: "Harmon, Guam" }));
    expect(mapState()).toEqual(["guam", "guam", "guam"]);

    // Arriving by the road arrows shows the island view by default.
    fireEvent.click(screen.getByRole("button", { name: "Previous milestone" }));
    fireEvent.click(screen.getByRole("button", { name: "Next milestone" }));
    expect(mapState()).toEqual(EXPECTED[5]);
  });

  it("the American Samoa quick-jump leaves the Guam view, even after repeated Harmon pin taps", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    const harmonPin = () => {
      const pins = document.querySelectorAll(
        "[data-testid=guam-village-route-map] g.cursor-pointer",
      );
      return pins[pins.length - 1]!;
    };
    fireEvent.click(harmonPin());
    expect(mapState()).toEqual(["guam", "guam", "guam"]);
    // Tapping the active Harmon pin again must not leave a pending Guam pick behind.
    fireEvent.click(harmonPin());
    expect(mapState()).toEqual(["guam", "guam", "guam"]);

    const pills = screen.getByTestId("oceania-pills");
    fireEvent.click(within(pills).getByRole("button", { name: /Am\. Samoa/ }));
    expect(mapState()).toEqual(["samoa", "samoa", "oceania"]);

    // Toggle back to Guam, then the quick-jump again.
    const views = screen.getByRole("group", { name: "Map view for this stop" });
    fireEvent.click(within(views).getByRole("button", { name: "Harmon, Guam" }));
    expect(mapState()).toEqual(["guam", "guam", "guam"]);
    fireEvent.click(within(pills).getByRole("button", { name: /Am\. Samoa/ }));
    expect(mapState()).toEqual(["samoa", "samoa", "oceania"]);
  });

  it("cuts between layers with no fade under reduced motion", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    expect(screen.getByTestId("heritage-journey-map").getAttribute("data-reduced")).toBe("true");
  });

  it("shows archive media and withdraws the picture caption if the image fails", () => {
    const item = stop(8, "sample", "1986", "Anigua", {
      map_stop: "anigua",
      media: PHOTO,
      body: "A visit. Pictured in 1986: a group.",
    });
    render(<HeritageRoadTimeline initialMilestones={[item]} reducedMotionOverride />);
    const panel = screen.getByTestId("heritage-active-card");
    const image = within(panel).getByAltText(PHOTO.alt_text);
    expect(image.getAttribute("loading")).toBe("lazy");
    expect(panel.textContent).not.toContain("Pictured");
    fireEvent.load(image);
    expect(panel.textContent).toContain("Pictured");
    fireEvent.error(image);
    expect(panel.textContent).not.toContain("Pictured");
    expect(panel.textContent).toContain("A visit.");
    expect(screen.queryByTestId("heritage-stop-photo")).toBeNull();
  });

  it.each([
    "marpac-logo.png",
    "award-2010.png",
    "media/2027/01/new-crest.png",
    "partner_logos/brand.webp",
  ])("keeps %s out of the photo frame", (key) => {
    const mark = { ...PHOTO, object_key: key, url: "https://media.ambros-e2e.invalid/" + key };
    const item = { ...ROAD[1]!, media: mark, body: "A stop. Pictured here." };
    render(<HeritageRoadTimeline initialMilestones={[item]} reducedMotionOverride />);
    expect(screen.queryByTestId("heritage-stop-photo")).toBeNull();
    expect(screen.getByTestId("heritage-active-card").textContent).not.toContain("Pictured");
  });

  it("uses the end of the move range and the opening year across later stops", () => {
    const stops = [
      stop(1, "move", "1962–1965", "Ypao Road, Tamuning", { map_stop: "tamuning" }),
      stop(2, "later", "1973", "Tamuning", { map_stop: "tamuning" }),
      stop(3, "opening", "1984", "Anigua", {
        map_stop: "anigua",
        body: "The office opened in 1984.",
      }),
      stop(4, "visit", "1986", "Anigua", { map_stop: "anigua" }),
    ];
    render(<HeritageRoadTimeline initialMilestones={stops} reducedMotionOverride />);
    fireEvent.click(screen.getByRole("tab", { name: /1973/ }));
    expect(screen.getByText("YPAO RD · BY 1965")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /1986/ }));
    expect(screen.getByText("ANIGUA · OPENED 1984")).toBeTruthy();
  });

  it("reads present-tense opening copy too", () => {
    const stops = [
      stop(1, "opening", "1984", "Anigua", {
        map_stop: "anigua",
        body: "Ambros opens its new Anigua office.",
      }),
      stop(2, "visit", "1986", "Anigua", { map_stop: "anigua" }),
    ];
    render(<HeritageRoadTimeline initialMilestones={stops} reducedMotionOverride />);
    fireEvent.click(screen.getByRole("tab", { name: /1986/ }));
    expect(screen.getByText("ANIGUA · OPENED 1984")).toBeTruthy();
  });

  it("does not invent dates for missing moves or openings", () => {
    render(
      <HeritageRoadTimeline
        initialMilestones={[
          stop(1, "visit", "1973", "Tamuning", { map_stop: "tamuning" }),
          stop(2, "visit-two", "1986", "Anigua", { map_stop: "anigua" }),
        ]}
        reducedMotionOverride
      />,
    );
    expect(screen.getByText("TAMUNING")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /1986/ }));
    expect(screen.getByText("ANIGUA")).toBeTruthy();
  });

  it("shows the small milestone photo and the company facts in the stop panel", () => {
    render(<HeritageRoadTimeline initialMilestones={ROAD} reducedMotionOverride />);
    const photo = screen.getByTestId("heritage-stop-photo").querySelector("img");
    expect(photo?.getAttribute("src")).toBe(PHOTO.url);
    expect(photo?.getAttribute("alt")).toBe(PHOTO.alt_text);
    expect(screen.queryByTestId("heritage-stop-facts")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
    const facts = screen.getByTestId("heritage-stop-facts");
    expect(facts.getAttribute("aria-label")).toBe("About MarPac");
    expect(within(facts).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByTestId("heritage-stop-photo")).toBeNull();
  });

  // Slice W3: the map reads the place staff chose, never words in the slug. A new stop (here a
  // 2027 Dededo warehouse, which no old guess knew) appears on the map as soon as it has a place.
  it("shows a new stop on the map once staff mark where it is, and leaves it off otherwise", () => {
    const newStop = stop(8, "2027-new-dededo-warehouse", "2027", "Dededo, Guam", {
      map_stop: "palau",
      big_number: "2027",
      big_number_caption: "Synthetic new warehouse",
    });
    const { unmount } = render(
      <HeritageRoadTimeline initialMilestones={[newStop]} reducedMotionOverride />,
    );
    expect(mapState()).toEqual(["palau", "palau", "oceania"]);
    const pills = within(screen.getByTestId("oceania-pills"));
    expect(pills.getByRole("button", { name: /Palau/ })).toHaveProperty("disabled", false);
    expect(pills.getByRole("button", { name: /Palau/ }).getAttribute("aria-pressed")).toBe("true");
    expect(pills.getByRole("button", { name: /Saipan/ })).toHaveProperty("disabled", true);
    expect(screen.getByTestId("heritage-active-card").textContent).toContain(
      "Synthetic new warehouse",
    );
    unmount();

    // No place chosen: nothing lights up, even when the slug and place name say "Palau" (the old
    // guess would have lit it), and the Guam route isn't advanced.
    render(
      <HeritageRoadTimeline
        initialMilestones={[
          {
            ...newStop,
            era_slug: "1990-shimbros-palau",
            stop_location: "Malakal, Koror, Palau",
            map_stop: null,
          },
        ]}
        reducedMotionOverride
      />,
    );
    expect(mapState()).toEqual(["guam", "guam", "guam"]);
    expect(
      within(screen.getByTestId("oceania-pills")).getByRole("button", { name: /Palau/ }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByTestId("guam-village-route-map").getAttribute("data-guam-progress-index"),
    ).toBe("-1");
  });

  it("jumps an island pill to the stop marked on that island, not an earlier all-islands stop", () => {
    render(
      <HeritageRoadTimeline
        initialMilestones={[
          stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam", { map_stop: "east_hagatna" }),
          stop(2, "synthetic-all-four", "2000", "All four", { map_stop: "all_islands" }),
          stop(3, "synthetic-palau", "2010", "Koror, Palau", { map_stop: "palau" }),
        ]}
        reducedMotionOverride
      />,
    );
    const pills = within(screen.getByTestId("oceania-pills"));
    fireEvent.click(pills.getByRole("button", { name: /Palau/ }));
    expect(screen.getByTestId("heritage-active-card").textContent).toContain("Synthetic 2010 stop");
    // Saipan has only the all-islands stop, so that's where its pill goes.
    fireEvent.click(pills.getByRole("button", { name: /Saipan/ }));
    expect(screen.getByTestId("heritage-active-card").textContent).toContain("Synthetic 2000 stop");
  });

  it("never renders a non-https milestone photo", () => {
    render(
      <HeritageRoadTimeline
        initialMilestones={[
          stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam", {
            photo: { ...PHOTO, url: "http://insecure.invalid/photo.jpg" },
          }),
        ]}
        reducedMotionOverride
      />,
    );
    expect(screen.queryByTestId("heritage-stop-photo")).toBeNull();
  });
});
