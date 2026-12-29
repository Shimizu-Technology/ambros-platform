// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { DEFAULT_COMMUNITY_INITIATIVES } from "../lib/communityEvents";
import { CommunityImpactSection } from "./CommunityImpactSection";

afterEach(cleanup);

it.each([true, false])("uses a single impact plate per missing photo (compact=%s)", (compact) => {
  render(
    <MemoryRouter>
      <CommunityImpactSection compact={compact} skipRemoteFetch />
    </MemoryRouter>,
  );
  const water = screen.getByTestId("community-card-typhoon-emergency-relief");
  const veterans = screen.getByTestId("community-card-veteran-community-support");
  for (const card of [water, veterans]) {
    expect(card.querySelector("img, figcaption")).toBeNull();
    expect(within(card).getByTestId("impact-plate")).toBeTruthy();
  }
  expect(within(water).getAllByText("100,000+")).toHaveLength(1);
  expect(within(veterans).getAllByText("Veteran & Island Community Stewardship")).toHaveLength(1);
});

it("keeps a replacement photo, caption and metric together", () => {
  const water = DEFAULT_COMMUNITY_INITIATIVES.find(
    (item) => item.slug === "typhoon-emergency-relief",
  )!;
  render(
    <MemoryRouter>
      <CommunityImpactSection
        skipRemoteFetch
        initialInitiatives={[
          {
            ...water,
            media: {
              id: 3,
              object_key: "sample/water.jpg",
              url: "https://example.test/water.jpg",
              alt_text: "Water distribution.",
              license_status: "licensed",
              usage_scope: "open_corporate",
            },
          },
        ]}
      />
    </MemoryRouter>,
  );
  expect(screen.queryByTestId("impact-plate")).toBeNull();
  expect(screen.getByText("Water distribution.").tagName).toBe("FIGCAPTION");
  expect(screen.getByText("100,000+")).toBeTruthy();
});
