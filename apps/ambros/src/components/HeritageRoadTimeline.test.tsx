// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { companyForMilestone } from "../lib/companies";
import { HeritageRoadTimeline } from "./HeritageRoadTimeline";

const STOPS: PublicHistoryMilestone[] = [
  {
    id: 1,
    year_label: "1949",
    era_slug: "1949-guam-founding",
    stop_location: "East Hagåtña, Guam",
    title: "Founded in East Hagåtña",
    body: "Synthetic founding stop.",
    sort_order: 10,
    media: null,
  },
  {
    id: 2,
    year_label: "1974",
    era_slug: "1974-marpac-saipan",
    stop_location: "Saipan, CNMI",
    title: "MarPac opens in Saipan",
    body: "Synthetic Saipan stop.",
    sort_order: 20,
    media: null,
  },
  {
    id: 3,
    year_label: "1990",
    era_slug: "1990-shimbros-palau",
    stop_location: "Malakal, Koror, Palau",
    title: "Shimbros opens in Palau",
    body: "Synthetic Palau stop.",
    sort_order: 30,
    media: null,
  },
  {
    id: 4,
    year_label: "2014",
    era_slug: "2014-harmon-hq-and-sopac",
    stop_location: "Harmon, Guam & Pago Pago, AS",
    title: "Harmon HQ and SoPac",
    body: "Synthetic 2014 stop.",
    sort_order: 40,
    media: null,
  },
];

function truckCrestOpacity(company: string) {
  const el = document.querySelector<SVGElement>(`[data-truck-crest="${company}"]`);
  return el?.style.opacity;
}

describe("HeritageRoadTimeline company crest", () => {
  afterEach(() => cleanup());

  it("maps each stop to its island company", () => {
    expect(STOPS.map((stop) => companyForMilestone(stop))).toEqual([
      "ambros",
      "marpac",
      "shimbros",
      "sopac",
    ]);
  });

  it("shows the stop's company crest in the combined panel and on the truck (instant under reduced motion)", () => {
    const crest = (key: string) => ({
      id: 1,
      object_key: `poc-v1/ambros-archive/${key}-logo.png`,
      url: `https://media.example.test/poc-v1/ambros-archive/${key}-logo.png`,
      alt_text: `${key} crest`,
      license_status: "licensed" as const,
      usage_scope: "open_corporate" as const,
    });
    render(
      <HeritageRoadTimeline
        initialMilestones={STOPS}
        reducedMotionOverride
        headingLevel="h2"
        crestMedia={{ marpac: crest("marpac"), shimbros: crest("shimbros"), sopac: crest("sopac") }}
      />,
    );

    const panel = screen.getByTestId("heritage-stop-panel");
    expect(within(panel).getByTestId("stop-company-crest").getAttribute("data-company")).toBe(
      "ambros",
    );
    expect(truckCrestOpacity("ambros")).toBe("1");
    expect(truckCrestOpacity("marpac")).toBe("0");

    fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
    expect(within(panel).getByTestId("stop-company-crest").getAttribute("data-company")).toBe(
      "marpac",
    );
    expect(truckCrestOpacity("marpac")).toBe("1");
    expect(truckCrestOpacity("ambros")).toBe("0");
    // Reduced motion: no crossfade transition
    const marpacCrest = document.querySelector<SVGElement>('[data-truck-crest="marpac"]');
    expect(marpacCrest?.style.transition).toBe("none");

    fireEvent.click(screen.getByRole("tab", { name: /2014/ }));
    expect(truckCrestOpacity("sopac")).toBe("1");

    // Crest images come only from the API-served crest media.
    const marpacImage = document.querySelector('[data-truck-crest="marpac"]');
    expect(marpacImage?.getAttribute("href")).toBe(
      "https://media.example.test/poc-v1/ambros-archive/marpac-logo.png",
    );

    // The truck stays strictly company livery: the AMBROS wordmark and crests only.
    const truck = screen.getByTestId("ambros-delivery-truck-svg");
    expect(truck.textContent).toBe("AMBROS");
  });

  it("keeps the Ambros emblem when a company crest is not served (filtered or missing)", () => {
    render(
      <HeritageRoadTimeline initialMilestones={STOPS} reducedMotionOverride crestMedia={{}} />,
    );
    fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
    expect(document.querySelector('[data-truck-crest="marpac"]')).toBeNull();
    expect(truckCrestOpacity("ambros")).toBe("1");
    const badge = screen.getByTestId("stop-company-crest");
    expect(badge.getAttribute("data-company")).toBe("marpac");
    expect(badge.querySelector("img")).toBeNull();
  });
});
