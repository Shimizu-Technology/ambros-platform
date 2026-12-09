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
  stop(1, "1949-guam-founding", "1949", "East Hagåtña, Guam", { photo: PHOTO }),
  stop(2, "1974-marpac-saipan", "1974", "Saipan, CNMI", {
    facts: ["Synthetic fact one.", "Synthetic fact two.", "Synthetic fact three."],
  }),
  stop(3, "1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)"),
  stop(4, "1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam"),
  stop(5, "1990-shimbros-palau", "1990", "Malakal, Koror, Palau"),
  stop(6, "2014-harmon-hq-and-sopac", "2014", "Harmon, Guam & Pago Pago, AS"),
  stop(7, "2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs"),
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
