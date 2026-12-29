// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicHistoryMilestone } from "../lib/historyMilestones";
import { COMPANY_LIVERY, companyForMilestone } from "../lib/companies";
import { HeritageRoadTimeline } from "./HeritageRoadTimeline";

const STOPS: PublicHistoryMilestone[] = [
  {
    id: 1,
    year_label: "1949",
    era_slug: "1949-guam-founding",
    map_stop: "east_hagatna",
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
    map_stop: "saipan",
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
    map_stop: "palau",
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
    map_stop: "harmon_american_samoa",
    stop_location: "Harmon, Guam & Pago Pago, AS",
    title: "Harmon HQ and SoPac",
    body: "Synthetic 2014 stop.",
    sort_order: 40,
    media: null,
  },
];

const crest = (key: string) => ({
  id: 1,
  object_key: `poc-v1/ambros-archive/${key}-logo.png`,
  url: `https://media.example.test/poc-v1/ambros-archive/${key}-logo.png`,
  alt_text: `${key} crest`,
  license_status: "licensed" as const,
  usage_scope: "open_corporate" as const,
});

function truckCrestOpacity(company: string) {
  const el = document.querySelector<SVGElement>(`[data-truck-crest="${company}"]`);
  return el?.style.opacity;
}

describe("HeritageRoadTimeline company crest", () => {
  afterEach(() => cleanup());

  it("previews one later stop per company without repeating the founding or the full map", () => {
    const later = {
      ...STOPS[0]!,
      year_label: "1950",
      era_slug: "second-stop",
      title: "Second stop",
    };
    const repeat = { ...later, year_label: "1960", era_slug: "third-stop" };
    render(
      <HeritageRoadTimeline
        compact
        initialMilestones={[STOPS[0]!, later, repeat, ...STOPS.slice(1)]}
        reducedMotionOverride
        crestMedia={{}}
      />,
    );
    const road = screen.getByTestId("heritage-road-timeline");
    expect(road.textContent).not.toContain("1960");
    expect(screen.queryByRole("tab", { name: /1949/ })).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.getByRole("tabpanel").textContent).toBe("Second stop");
    expect(screen.queryByTestId("heritage-journey-map")).toBeNull();
    fireEvent.keyDown(screen.getByRole("tab", { selected: true }), { key: "End" });
    expect(screen.getByRole("tabpanel").textContent).toBe(STOPS[3]!.title);
    expect(document.querySelector<SVGElement>('[data-truck-name="sopac"]')?.style.opacity).toBe(
      "1",
    );
  });

  it("maps each stop to its island company", () => {
    expect(STOPS.map((stop) => companyForMilestone(stop))).toEqual([
      "ambros",
      "marpac",
      "shimbros",
      "sopac",
    ]);
  });

  it("shows the stop's company crest in the combined panel and on the truck (instant under reduced motion)", () => {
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
    const marpacImage = document.querySelector('[data-truck-crest="marpac"] image');
    expect(marpacImage?.getAttribute("href")).toBe(
      "https://media.example.test/poc-v1/ambros-archive/marpac-logo.png",
    );

    // The truck stays strictly company livery: company names and crests only.
    const truck = screen.getByTestId("ambros-delivery-truck-svg");
    expect(Array.from(truck.querySelectorAll("text")).map((t) => t.textContent)).toEqual([
      "AMBROS",
      "MARPAC",
      "SHIMBROS",
      "SOPAC",
    ]);
  });

  it("repaints the truck in each company's livery and lettering, instantly under reduced motion", () => {
    render(
      <HeritageRoadTimeline initialMilestones={STOPS} reducedMotionOverride crestMedia={{}} />,
    );
    const part = (name: string) =>
      document.querySelector<SVGElement>(`[data-truck-part="${name}"]`)!.style;
    const shownName = () =>
      Array.from(document.querySelectorAll<SVGTextElement>("[data-truck-name]"))
        .filter((t) => t.style.opacity === "1")
        .map((t) => t.textContent);

    expect(part("box").fill.toLowerCase()).toMatch(/#ffffff|rgb\(255, 255, 255\)/);
    expect(shownName()).toEqual(["AMBROS"]);

    const expected: [RegExp, string, string][] = [
      [/1974/, "saipan-marpac", "MARPAC"],
      [/1990/, "palau-shimbros", "SHIMBROS"],
      [/2014/, "american-samoa-sopac", "SOPAC"],
    ];
    for (const [tab, slug, name] of expected) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      expect(toHex(part("box").fill)).toBe(COMPANY_LIVERY[slug]!.box.toLowerCase());
      expect(toHex(part("cab").fill)).toBe(COMPANY_LIVERY[slug]!.cab.toLowerCase());
      expect(part("box").transition).toBe("none");
      expect(shownName()).toEqual([name]);
    }

    // No crest served for MarPac: no badge, and never the Ambros emblem on another truck.
    fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
    expect(document.querySelector('[data-truck-crest="marpac"]')).toBeNull();
    expect(truckCrestOpacity("ambros")).toBe("0");
    const badge = screen.getByTestId("stop-company-crest");
    expect(badge.getAttribute("data-company")).toBe("marpac");
    expect(badge.querySelector("img")).toBeNull();
  });

  describe("mid-drive livery", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
    function road(stops = STOPS) {
      vi.useFakeTimers();
      render(
        <HeritageRoadTimeline
          initialMilestones={stops}
          reducedMotionOverride={false}
          crestMedia={{
            marpac: crest("marpac"),
            shimbros: crest("shimbros"),
            sopac: crest("sopac"),
          }}
        />,
      );
      return (year: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(year) }));
    }
    function advance(ms: number) {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    }
    function expectCrest(name: string) {
      for (const key of ["ambros", "marpac", "shimbros", "sopac"]) {
        expect(truckCrestOpacity(key), key).toBe(key === name ? "1" : "0");
      }
    }

    it("drives immediately and uses a ready destination even while other badges decode", async () => {
      const finish: (() => void)[] = [];
      const urls: string[] = [];
      vi.stubGlobal(
        "Image",
        class {
          src = "";
          decode() {
            urls.push(this.src);
            return new Promise<void>((resolve) => finish.push(resolve));
          }
        },
      );
      const go = road();
      expect(urls).toEqual(["marpac", "shimbros", "sopac"].map((key) => crest(key).url));
      go("1974");
      go("1990");
      const truck = screen.getByTestId("heritage-truck-track");
      expect(truck.classList.contains("moving")).toBe(true);
      await act(async () => finish[1]!());
      advance(600);
      expectCrest("shimbros");

      go("1974");
      advance(500);
      const lettering = document.querySelector<SVGElement>('[data-truck-name="marpac"]')!;
      expect(lettering.style.opacity).toBe("1");
      expect(truckCrestOpacity("marpac")).toBe("0");
      advance(3000);
      await act(async () => finish[0]!());
      expect(truck.classList.contains("moving")).toBe(false);
      expect(lettering.style.opacity).toBe("1");
      expect(truckCrestOpacity("marpac")).toBe("0");
      go("1949");
      advance(1000);
      go("1974");
      advance(500);
      expectCrest("marpac");
    });

    it("reverses after the fade fires without restoring the first crest early", () => {
      const go = road();
      go("1974");
      advance(480);
      expectCrest("marpac");
      go("1949");
      advance(379);
      expectCrest("marpac");
      advance(1);
      expectCrest("ambros");
      advance(1200);
      expectCrest("ambros");
      expect(screen.getByTestId("heritage-truck-track").classList.contains("moving")).toBe(false);
    });

    it("retargets from the painted road coordinate while the camera pans", () => {
      const go = road();
      go("2014");
      const truck = screen.getByTestId("heritage-truck-track");
      const world = truck.closest<HTMLElement>(".road-world")!;
      // Painted center is 122px along the road, still before the 472px target.
      vi.spyOn(world, "getBoundingClientRect").mockReturnValue(new DOMRect(-40, 0, 744, 100));
      vi.spyOn(truck, "getBoundingClientRect").mockReturnValue(new DOMRect(32, 0, 100, 50));
      go("1990");
      expect(truck.style.transition).toContain("1120ms");
      const wheel = truck.querySelector<SVGGElement>(".ambros-truck-wheel")!;
      expect(wheel.style.transition).toContain("1120ms");
      expect(parseFloat(wheel.style.transform.slice(7))).toBeCloseTo(
        (400 / ((Math.PI * 160 * 25) / 244)) * 360,
      );
      advance(439);
      expectCrest("ambros");
      advance(1);
      expectCrest("shimbros");
    });

    it("centers one symmetric 240ms fade on the whole jump in both directions", () => {
      const go = road();
      // Three 200px gaps in jsdom give a 1420ms trip. Only the endpoints participate.
      for (const [year, from, to] of [
        ["2014", "ambros", "sopac"],
        ["1949", "sopac", "ambros"],
      ] as const) {
        go(year);
        advance(589);
        expectCrest(from);
        advance(1);
        expectCrest(to);
        expect(
          document.querySelector<SVGElement>(`[data-truck-crest="${to}"]`)?.style.transition,
        ).toBe("opacity 240ms ease-in-out");
        advance(830);
        expectCrest(to);
        expect(screen.getByTestId("heritage-truck-track").classList.contains("moving")).toBe(false);
      }
    });

    it("cancels an abandoned fade and never restores a previous crest on retarget", () => {
      const go = road();
      go("1974");
      advance(300);
      go("1990");
      advance(379);
      expectCrest("ambros");
      advance(1);
      expectCrest("shimbros");
      advance(120);
      go("2014");
      advance(379);
      expectCrest("shimbros");
      advance(1);
      expectCrest("sopac");
      advance(1500);
      expectCrest("sopac");
    });

    it("leaves the crest untouched between two stops of the same company", () => {
      const go = road([STOPS[0]!, { ...STOPS[0]!, id: 5, era_slug: "second", year_label: "1950" }]);
      const badge = document.querySelector('[data-truck-crest="ambros"]')!;
      const changes = new MutationObserver(() => {});
      changes.observe(badge, { attributes: true });
      go("1950");
      advance(500);
      expectCrest("ambros");
      advance(500);
      expect(changes.takeRecords()).toHaveLength(0);
      changes.disconnect();
    });
  });

  it("keeps driving when only the viewport height changes", () => {
    vi.useFakeTimers();
    try {
      render(
        <HeritageRoadTimeline
          initialMilestones={STOPS}
          reducedMotionOverride={false}
          crestMedia={{}}
        />,
      );
      const road = screen.getByTestId("heritage-road-stage");
      const truck = screen.getByTestId("heritage-truck-track");
      const track = road.querySelector<HTMLElement>(".road-world")!;
      const initialWidth = track.style.width;
      Object.defineProperty(road, "clientWidth", { value: 390 });
      fireEvent(window, new Event("resize"));
      expect(track.style.width).not.toBe(initialWidth);

      fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
      act(() => {
        vi.advanceTimersByTime(600);
      });
      vi.stubGlobal("innerHeight", window.innerHeight + 60);
      fireEvent(window, new Event("resize"));
      expect(truck.classList.contains("moving")).toBe(true);
      expect(truckCrestOpacity("ambros")).toBe("0");
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(truck.classList.contains("moving")).toBe(false);
      expect(truckCrestOpacity("ambros")).toBe("0");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("re-selecting the destination stop keeps the first move's arrival timer", () => {
    vi.useFakeTimers();
    try {
      render(
        <HeritageRoadTimeline
          initialMilestones={STOPS}
          reducedMotionOverride={false}
          crestMedia={{}}
        />,
      );
      fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
      act(() => {
        vi.advanceTimersByTime(600);
      });
      fireEvent.click(screen.getByRole("tab", { name: /1974/ }));
      act(() => {
        vi.advanceTimersByTime(500);
      });
      // The first move (1000ms minimum) has arrived: the MarPac lettering is showing.
      const shown = Array.from(document.querySelectorAll<SVGTextElement>("[data-truck-name]"))
        .filter((t) => t.style.opacity === "1")
        .map((t) => t.textContent);
      expect(shown).toEqual(["MARPAC"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps every livery's side lettering AA-legible (4.5:1) on its box colour", () => {
    for (const livery of Object.values(COMPANY_LIVERY)) {
      expect(contrast(livery.text, livery.box), livery.name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

function toHex(value: string): string {
  const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(value);
  if (!m) return value.toLowerCase();
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
