// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CommunityEventsView } from "./CommunityEventsView";
import type { AdminApiClient } from "../lib/api";
import { EVERYWHERE, permissionMap } from "../test/roleFixtures";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function mockApi(): AdminApiClient {
  return {
    listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
    listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [], branches: [] }),
  } as unknown as AdminApiClient;
}

describe("CommunityEventsView driven by /admin/me permissions", () => {
  it("J2.6: Current Guam events only shows the events tab, never loads initiatives, and offers only Current Guam", async () => {
    const api = mockApi();
    render(
      <CommunityEventsView
        api={api}
        me={{
          permissions: permissionMap({
            "current.events": EVERYWHERE,
            "current.promotions": EVERYWHERE,
            "media.assets": EVERYWHERE,
          }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Curated Events/ })).toBeTruthy();
    });
    expect(screen.queryByRole("tab", { name: /Community Initiatives/ })).toBeNull();
    expect(api.listCommunityInitiatives).not.toHaveBeenCalled();
    expect(api.listCuratedEvents).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /New Event/ }));
    const scope = screen.getByLabelText("Site Scope") as HTMLSelectElement;
    expect(
      within(scope)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Current Guam"]);
    expect(scope.value).toBe("current");
  });

  it("offers Both Sites only to someone who manages both event permissions", async () => {
    const api = mockApi();
    render(
      <CommunityEventsView
        api={api}
        me={{
          permissions: permissionMap({
            "ambros.events": EVERYWHERE,
            "current.events": EVERYWHERE,
            "ambros.community": EVERYWHERE,
          }),
        }}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Community Initiatives/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("tab", { name: /Curated Events/ }));
    fireEvent.click(await screen.findByRole("button", { name: /New Event/ }));
    const scope = screen.getByLabelText("Site Scope") as HTMLSelectElement;
    expect(
      within(scope)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Ambros Corporate", "Current Guam", "Both Sites"]);
  });
});
