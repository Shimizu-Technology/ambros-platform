// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { mediaUrl } from "./lib/config";
import { filterEvents } from "./lib/events";
import { buildDemoFixtures } from "./data/fixtures";
import { guamTime } from "./lib/time";

afterEach(cleanup);

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("apps/current shell", () => {
  it.each(["/", "/events", "/scan", "/rewards", "/terms", "/privacy", "/s/K7Q2MX4PD"])(
    "%s has no age gate and only the closed sheet is inert",
    async (path) => {
      const { container } = renderAt(path);
      await screen.findByRole("main");
      expect(document.getElementById("age-gate")).toBeNull();
      expect([...container.querySelectorAll("[inert]")]).toEqual([screen.getByTestId("sheet")]);
      expect(document.body.textContent).not.toMatch(/Verify age|Reset age gate/);
    },
  );

  it("has the four tabs: Drop · Events · Scan · Rewards", () => {
    renderAt("/");
    const tabs = screen.getByRole("navigation", { name: "Tabs" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Drop", "Events", "Scan", "Rewards"]);
  });

  it("renders the footer responsibility line and the quiet demo-data label", async () => {
    renderAt("/rewards");
    const footer = await screen.findByTestId("site-footer");
    expect(footer.textContent).toContain("21+ · Enjoy responsibly.");
    expect(
      within(footer).getByRole("link", { name: "responsibility.org" }).getAttribute("href"),
    ).toBe("https://www.responsibility.org/");
    expect(within(footer).getByTestId("demo-data-label")).toBeTruthy();
    expect(within(footer).getByTestId("footer-shimizu-credit").getAttribute("href")).toBe(
      "https://shimizu-technology.com/?utm_source=current-guam&utm_medium=referral&utm_campaign=site-credit",
    );
  });

  it("builds media URLs from the media base under poc-v1/current-guam", () => {
    expect(mediaUrl("merch/bl-trucker.webp", "https://media.example.invalid/")).toBe(
      "https://media.example.invalid/poc-v1/current-guam/merch/bl-trucker.webp",
    );
  });
});

describe("events in Pacific/Guam", () => {
  // Wed Dec 9, 2026, noon in Guam.
  const now = guamTime(2026, 12, 9, 12);
  const { events } = buildDemoFixtures(now);

  it("Tonight is today’s Guam date, This weekend is Fri–Sun, All is every upcoming day", () => {
    expect(filterEvents(events, "tonight", now).map((e) => e.id)).toEqual(["promo-night"]);
    expect(filterEvents(events, "weekend", now).map((e) => e.id)).toEqual([
      "oak-smoke",
      "friday-out",
      "golf",
      "drop-popup",
      "wine-bakery",
      "cleanup",
    ]);
    expect(filterEvents(events, "all", now)).toHaveLength(events.length);
  });

  it("marks alcohol events 21+", () => {
    expect(events.filter((e) => e.adultOnly).map((e) => e.id)).toContain("friday-out");
    expect(events.find((e) => e.id === "cleanup")?.adultOnly).toBe(false);
  });
});
