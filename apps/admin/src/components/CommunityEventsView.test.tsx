// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CommunityEventsView } from "./CommunityEventsView";
import type { AdminApiClient } from "../lib/api";
import type { AdminCuratedEvent } from "../types/admin";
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

  it("shows Edit and Delete only on events whose scope the person manages, and New Event only with manage", async () => {
    const event = (id: number, site_scope: AdminCuratedEvent["site_scope"]): AdminCuratedEvent => ({
      id,
      slug: `event-${id}`,
      title: `Event ${id}`,
      site_scope,
      timezone: "Pacific/Guam",
      starts_at: "2027-01-10T09:00:00Z",
      ends_at: null,
      venue: null,
      summary: "Synthetic event.",
      rules_pdf_url: null,
      partner_link_url: null,
      source_kind: "curated",
      age_gate_21: false,
      branch_id: null,
      media_id: null,
      is_sample: false,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    });
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi.fn().mockResolvedValue({
        curated_events: [event(1, "current"), event(2, "ambros"), event(3, "both")],
        branches: [],
      }),
    } as unknown as AdminApiClient;
    const everywhere = { all: true, branch_ids: [], pickup_store_ids: [] };
    const viewOnly = {
      view: everywhere,
      manage: { all: false, branch_ids: [], pickup_store_ids: [] },
    };
    render(
      <CommunityEventsView
        api={api}
        me={{
          permissions: {
            ...permissionMap({ "current.events": EVERYWHERE }),
            "ambros.events": viewOnly,
          },
        }}
      />,
    );

    const currentRow = await screen.findByTestId("event-row-1");
    expect(within(currentRow).getByRole("button", { name: "Edit Event 1" })).toBeTruthy();
    expect(within(currentRow).getByRole("button", { name: "Delete Event 1" })).toBeTruthy();
    for (const id of [2, 3]) {
      const row = screen.getByTestId(`event-row-${id}`);
      expect(within(row).queryByRole("button", { name: `Edit Event ${id}` })).toBeNull();
      expect(within(row).queryByRole("button", { name: `Delete Event ${id}` })).toBeNull();
      expect(within(row).getByTestId(`event-view-only-${id}`)).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: /New Event/ })).toBeTruthy();

    cleanup();
    render(<CommunityEventsView api={api} me={{ permissions: { "current.events": viewOnly } }} />);
    await screen.findByTestId("event-row-1");
    expect(screen.queryByRole("button", { name: /New Event/ })).toBeNull();
    expect(screen.getByTestId("event-view-only-1")).toBeTruthy();
  });

  it("lets someone with ambros.community view see initiatives without New, Edit or Delete", async () => {
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({
        community_initiatives: [
          {
            id: 7,
            slug: "beach-cleanup",
            title: "Beach cleanup",
            metric_highlight: null,
            body: "Synthetic initiative.",
            media_id: null,
            sort_order: 1,
            active: true,
            created_at: "2026-12-08T00:00:00Z",
            updated_at: "2026-12-08T00:00:00Z",
          },
        ],
      }),
      listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [], branches: [] }),
    } as unknown as AdminApiClient;
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    render(
      <CommunityEventsView
        api={api}
        me={{ permissions: { "ambros.community": { view: EVERYWHERE, manage: none } } }}
      />,
    );

    expect(await screen.findByTestId("initiative-view-only-7")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New Initiative/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit Beach cleanup/ })).toBeNull();
  });
});
