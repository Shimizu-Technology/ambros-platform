// @vitest-environment jsdom
import "../test/editorDom";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AdminApiClient } from "../lib/api";
import type {
  AdminAnnouncement,
  AdminBrand,
  AdminCommunityInitiative,
  AdminContactDesk,
  AdminCuratedEvent,
  AdminMeResponse,
  AdminPromotion,
} from "../types/admin";
import { BrandsView } from "./BrandsView";
import { CommunityEventsView } from "./CommunityEventsView";
import { PromotionsView } from "./PromotionsView";
import { BranchesAnnouncementsView } from "./BranchesAnnouncementsView";
import { ContactDesksView } from "./ContactDesksView";
import { EVERYWHERE, fixtureAssignment, permissionMap } from "../test/roleFixtures";
import { ListThumb, scrollLockCount, TabRow, unlockScroll } from "../ui";
import { fakeGetPhotoPicker } from "../test/photoPicker";

// Slice W1: each content list shows what matters without opening Edit: a thumbnail (or a "no
// photo" placeholder), plain status words and island names, and the filter tabs.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

const T = "2026-12-09T00:00:00Z";
const PHOTO = "https://media.example.test/w1-thumb.webp";
const BRANCHES = [
  {
    id: 1,
    slug: "guam-hq",
    name: "Guam Headquarters",
    territory_code: "GU",
    timezone: "Pacific/Guam",
  },
  {
    id: 2,
    slug: "saipan-marpac",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
  },
];

function thumbImg(testId: string): HTMLImageElement | null {
  return screen.getByTestId(testId).querySelector("img");
}

describe("Brands list", () => {
  function brand(id: number, overrides: Partial<AdminBrand> = {}): AdminBrand {
    return {
      id,
      brand_category_id: 4,
      category_slug: "non-alcoholic",
      category_name: "Non-Alcoholic Beverages",
      regulated_category: false,
      slug: `synthetic-brand-${id}`,
      name: `Synthetic Brand ${id}`,
      supplier_name: "Synthetic Supplier",
      brand_family_id: null,
      summary: null,
      tasting_notes: null,
      is_tobacco_corporate_only: false,
      logo_media_asset_id: null,
      logo_media: null,
      hero_media_asset_id: null,
      hero_media: null,
      new_until: null,
      is_new_arrival: false,
      territory_slugs: ["guam-hq", "saipan-marpac"],
      service_market_ids: [],
      external_url: null,
      featured: false,
      sort_order: id,
      active: true,
      is_sample: true,
      created_at: T,
      updated_at: T,
      ...overrides,
    };
  }

  const withLogo = brand(1, {
    logo_media_asset_id: 50,
    logo_media: {
      id: 50,
      object_key: "media/w1-logo.webp",
      url: "https://media.example.test/w1-logo.webp",
      thumb_url: PHOTO,
      alt_text: "Synthetic logo",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
    },
  });
  const noLogo = brand(2);
  const tobacco = brand(3, {
    category_slug: "tobacco",
    category_name: "Tobacco (Corporate)",
    is_tobacco_corporate_only: true,
  });

  function api(): AdminApiClient {
    return {
      listBrands: vi.fn().mockResolvedValue({
        brands: [withLogo, noLogo, tobacco],
        brand_categories: [],
        branches: BRANCHES,
        service_markets: [],
        guam_date: "2026-12-09",
      }),
    } as unknown as AdminApiClient;
  }

  it("shows the logo thumbnail, a placeholder without one, and island names instead of slugs", async () => {
    render(<BrandsView api={api()} />);
    const row = await screen.findByTestId("admin-brand-row-synthetic-brand-1");
    expect(thumbImg("brand-thumb-1")?.getAttribute("src")).toBe(PHOTO);
    expect(thumbImg("brand-thumb-2")).toBeNull();
    expect(screen.getByTestId("brand-thumb-2").getAttribute("data-empty")).toBe("true");
    // The visible "No logo yet" badge says it once; the placeholder adds no second label.
    expect(screen.getByTestId("brand-thumb-2").textContent).toBe("");
    expect(
      within(screen.getByTestId("admin-brand-row-synthetic-brand-2")).getAllByText("No logo yet"),
    ).toHaveLength(1);
    expect(row.textContent).toContain("Islands: Guam Headquarters, Saipan Branch");
    expect(row.textContent).not.toContain("guam-hq");
    expect(row.textContent).not.toContain("/synthetic-brand-1");
  });

  it("says the logo is unavailable when a chosen logo's file won't load", async () => {
    render(<BrandsView api={api()} />);
    await screen.findByTestId("admin-brand-row-synthetic-brand-1");
    fireEvent.error(thumbImg("brand-thumb-1")!);
    const thumb = screen.getByTestId("brand-thumb-1");
    expect(thumb.getAttribute("data-empty")).toBe("true");
    // No "No logo yet" badge on this row (it has a logo), so the placeholder names itself.
    expect(thumb.textContent).toBe("Logo unavailable");
    expect(
      within(screen.getByTestId("admin-brand-row-synthetic-brand-1")).queryByText("No logo yet"),
    ).toBeNull();
  });

  it("filters to brands missing a logo, never counting text-only tobacco listings", async () => {
    render(<BrandsView api={api()} />);
    await screen.findByTestId("admin-brand-row-synthetic-brand-1");
    const filter = screen.getByTestId("brands-missing-logo-filter");
    expect(filter.textContent).toBe("Missing logo (1)");
    expect(filter.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(filter);
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    // The label never changes when tapped (UI-07); only the pressed state does.
    expect(filter.textContent).toBe("Missing logo (1)");
    expect(screen.getByRole("button", { name: /^Brands/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.queryByTestId("admin-brand-row-synthetic-brand-1")).toBeNull();
    expect(screen.queryByTestId("admin-brand-row-synthetic-brand-3")).toBeNull();
    expect(
      within(screen.getByTestId("admin-brand-row-synthetic-brand-2")).getByText("No logo yet", {
        selector: "span.rounded-md",
      }),
    ).toBeTruthy();
    expect(window.location.search).toContain("brand_logo=missing");
  });
});

describe("Events and community programs lists", () => {
  function event(id: number, overrides: Partial<AdminCuratedEvent> = {}): AdminCuratedEvent {
    return {
      id,
      slug: `synthetic-event-${id}`,
      title: `Synthetic event ${id}`,
      site_scope: "both",
      timezone: "Pacific/Guam",
      starts_at: "2099-08-15T08:00:00Z",
      ends_at: "2099-08-15T11:00:00Z",
      venue: "Synthetic Beach Park",
      summary: "Synthetic summary.",
      rules_pdf_url: null,
      partner_link_url: null,
      source_kind: "curated",
      age_gate_21: false,
      branch_id: 2,
      branch_name: "Saipan Branch",
      media_id: null,
      media: null,
      is_sample: true,
      active: true,
      created_at: T,
      updated_at: T,
      ...overrides,
    };
  }

  const upcoming = event(1, {
    media_id: 7,
    media: { id: 7, url: "https://media.example.test/full.webp", thumb_url: PHOTO, alt_text: "x" },
  });
  const pastOlder = event(2, { starts_at: "2020-01-01T08:00:00Z", ends_at: null });
  const pastNewer = event(3, { starts_at: "2021-01-01T08:00:00Z", ends_at: null });
  const hidden = event(4, { active: false, branch_id: null, branch_name: null });

  const program: AdminCommunityInitiative = {
    id: 1,
    slug: "synthetic-reef",
    title: "Synthetic reef cleanup",
    metric_highlight: null,
    body: "Synthetic body.",
    media_id: 7,
    media: { id: 7, url: null, thumb_url: PHOTO, alt_text: "x", waiting_for_approval: true },
    sort_order: 10,
    active: true,
    created_at: T,
    updated_at: T,
  };

  function api(): AdminApiClient {
    return {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [program] }),
      listCuratedEvents: vi.fn().mockResolvedValue({
        curated_events: [upcoming, pastOlder, pastNewer, hidden],
        branches: BRANCHES,
      }),
    } as unknown as AdminApiClient;
  }

  it("shows a program's thumbnail and plain status, with no slug", async () => {
    render(<CommunityEventsView api={api()} />);
    const row = await screen.findByTestId("initiative-row-1");
    expect(thumbImg("initiative-thumb-1")?.getAttribute("src")).toBe(PHOTO);
    expect(row.textContent).toContain("Showing");
    expect(row.textContent).not.toContain("synthetic-reef");
    // Slice M-Rights: its photo isn't approved for the live site yet.
    expect(row.querySelector("[data-testid='photo-waiting-badge']")?.textContent).toBe(
      "Photo waiting for approval",
    );
  });

  it("splits events into Upcoming, Past and Hidden with date, time, island and site in words", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    render(<CommunityEventsView api={api()} />);
    const upcomingTab = await screen.findByRole("tab", { name: /Upcoming/ });
    expect(upcomingTab.getAttribute("aria-selected")).toBe("true");
    expect(upcomingTab.textContent).toContain("(1)");
    expect(screen.getByRole("tab", { name: /Past/ }).textContent).toContain("(2)");
    expect(screen.getByRole("tab", { name: /Hidden/ }).textContent).toContain("(1)");

    const row = screen.getByTestId("event-row-1");
    expect(screen.getByTestId("event-when-1").textContent).toBe(
      "Sat, Aug 15, 2099 · 6:00 PM – 9:00 PM Guam time",
    );
    expect(row.textContent).toContain("Saipan Branch");
    expect(row.textContent).toContain("Ambros website and Current Guam app");
    expect(row.textContent).not.toContain("both");
    expect(row.textContent).not.toContain("synthetic-event-1");
    expect(thumbImg("event-thumb-1")?.getAttribute("src")).toBe(PHOTO);
    expect(screen.queryByTestId("event-row-2")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Past/ }));
    const rows = screen.getAllByTestId(/^event-row-/).map((node) => node.dataset.testid);
    // Newest past event first.
    expect(rows).toEqual(["event-row-3", "event-row-2"]);
    expect(thumbImg("event-thumb-2")).toBeNull();
    expect(window.location.search).toContain("event_list=past");

    fireEvent.click(screen.getByRole("tab", { name: /Hidden/ }));
    const hiddenRow = screen.getByTestId("event-row-4");
    expect(hiddenRow.textContent).toContain("All islands");
    expect(hiddenRow.textContent).toContain("Hidden");
  });

  it("opens the first tab that has events when nothing is upcoming", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    const onlyPast = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi
        .fn()
        .mockResolvedValue({ curated_events: [pastOlder], branches: BRANCHES }),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={onlyPast} />);
    const pastTab = await screen.findByRole("tab", { name: /Past/ });
    expect(pastTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("event-row-2")).toBeTruthy();
  });

  it("keeps each tab's count and rows in step while an event is being edited", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    const base = api();
    const updateCuratedEvent = vi.fn(async () => ({
      curated_event: { ...upcoming, active: false },
    }));
    render(
      <CommunityEventsView
        api={
          {
            ...base,
            updateCuratedEvent,
            getPhotoPicker: fakeGetPhotoPicker([]),
          } as unknown as AdminApiClient
        }
      />,
    );
    const row = await screen.findByTestId("event-row-1");
    fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
    const form = screen.getByTestId("event-edit-form-1");
    const title = within(form).getByLabelText(/Event Title/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Synthetic event 1, renamed" } });

    // Hide it while its editor is open: the list follows it to Hidden in the same update, so the
    // same editor stays mounted with what was typed, and its Active box shows the new value.
    fireEvent.click(within(row).getByRole("button", { name: "Hide" }));
    const hiddenTab = screen.getByRole("tab", { name: /Hidden/ });
    await waitFor(() => expect(hiddenTab.getAttribute("aria-selected")).toBe("true"));
    expect(hiddenTab.textContent).toContain("(2)");
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);
    expect(title.isConnected).toBe(true);
    expect(title.value).toBe("Synthetic event 1, renamed");
    expect(
      (within(form).getByRole("checkbox", { name: /Visible on public site/ }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(screen.getAllByTestId(/^event-row-/)).toHaveLength(2);
    expect(screen.getByRole("tab", { name: /Upcoming/ }).textContent).toContain("(0)");
    expect(window.location.search).toContain("event_list=hidden");

    // The typed title is an unsaved change: switching tabs asks first, and Keep editing stays.
    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/ }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask.textContent).toContain("Leave without saving?");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(hiddenTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);

    // Leaving without saving closes the editor; that tab shows exactly its own count.
    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/ }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Leave without saving",
      }),
    );
    await waitFor(() => expect(screen.queryAllByTestId(/^event-row-/)).toHaveLength(0));
    expect(screen.getByTestId("events-tab-empty")).toBeTruthy();
    expect(screen.queryByTestId("event-edit-form-1")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Past/ }));
    expect(screen.getAllByTestId(/^event-row-/)).toHaveLength(2);
  });

  it("does nothing when the tab already shown is clicked, even with an editor open", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    render(
      <CommunityEventsView
        api={{ ...api(), getPhotoPicker: fakeGetPhotoPicker([]) } as unknown as AdminApiClient}
      />,
    );
    const row = await screen.findByTestId("event-row-1");
    fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
    const form = screen.getByTestId("event-edit-form-1");
    fireEvent.change(within(form).getByLabelText(/Event Title/), {
      target: { value: "Typed but not saved" },
    });
    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/ }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);
    expect((within(form).getByLabelText(/Event Title/) as HTMLInputElement).value).toBe(
      "Typed but not saved",
    );
  });

  it("switches tabs straight away when the open editor has no unsaved changes", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    render(
      <CommunityEventsView
        api={{ ...api(), getPhotoPicker: fakeGetPhotoPicker([]) } as unknown as AdminApiClient}
      />,
    );
    const row = await screen.findByTestId("event-row-1");
    fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Past/ }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByTestId("event-edit-form-1")).toBeNull();
    expect(screen.getAllByTestId(/^event-row-/)).toHaveLength(2);
  });

  // One guard (requestLeaveEditor) for everything that would close or replace a dirty editor.
  describe("leaving an event editor with unsaved changes", () => {
    const second = event(5, { title: "Synthetic event 5", starts_at: "2099-09-01T08:00:00Z" });

    async function openDirtyEditor(overrides: Partial<AdminApiClient> = {}) {
      window.history.replaceState(null, "", "/?section=events&tab=events");
      const base = api();
      const listCuratedEvents = vi.fn().mockResolvedValue({
        curated_events: [upcoming, second, pastOlder, pastNewer, hidden],
        branches: BRANCHES,
      });
      render(
        <CommunityEventsView
          api={
            {
              ...base,
              listCuratedEvents,
              getPhotoPicker: fakeGetPhotoPicker([]),
              ...overrides,
            } as unknown as AdminApiClient
          }
        />,
      );
      const row = await screen.findByTestId("event-row-1");
      fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
      const form = screen.getByTestId("event-edit-form-1");
      fireEvent.change(within(form).getByLabelText(/Event Title/), {
        target: { value: "Typed but not saved" },
      });
      return form;
    }

    function titleIn(form: HTMLElement) {
      return (within(form).getByLabelText(/Event Title/) as HTMLInputElement).value;
    }

    async function answer(label: "Keep editing" | "Leave without saving") {
      const ask = await screen.findByRole("alertdialog");
      expect(ask.textContent).toContain("Leave without saving?");
      fireEvent.click(within(ask).getByRole("button", { name: label }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    }

    it("the Community Initiatives tab asks first, and the tab already shown does nothing", async () => {
      const form = await openDirtyEditor();
      fireEvent.click(screen.getByRole("tab", { name: /Curated Events/ }));
      expect(screen.queryByRole("alertdialog")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/ }));
      await answer("Keep editing");
      expect(screen.getByTestId("event-edit-form-1")).toBe(form);
      expect(titleIn(form)).toBe("Typed but not saved");
      expect(
        screen.getByRole("tab", { name: /Curated Events/ }).getAttribute("aria-selected"),
      ).toBe("true");

      fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/ }));
      await answer("Leave without saving");
      expect(await screen.findByTestId("initiative-row-1")).toBeTruthy();
      // Back on events, the editor is gone and nothing asks.
      fireEvent.click(screen.getByRole("tab", { name: /Curated Events/ }));
      expect(screen.queryByTestId("event-edit-form-1")).toBeNull();
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("New Event asks first, then opens an empty create form", async () => {
      const form = await openDirtyEditor();
      fireEvent.click(screen.getByRole("button", { name: /New Event/ }));
      await answer("Keep editing");
      expect(screen.getByTestId("event-edit-form-1")).toBe(form);
      expect(screen.queryByTestId("event-create-form")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /New Event/ }));
      await answer("Leave without saving");
      const create = screen.getByTestId("event-create-form");
      expect(titleIn(create)).toBe("");
      expect(screen.queryByTestId("event-edit-form-1")).toBeNull();
    });

    it("Edit on another row asks first, then opens that event", async () => {
      const form = await openDirtyEditor();
      const other = screen.getByTestId("event-row-5");
      fireEvent.click(within(other).getByRole("button", { name: /Edit Synthetic event 5/ }));
      await answer("Keep editing");
      expect(screen.getByTestId("event-edit-form-1")).toBe(form);
      expect(titleIn(form)).toBe("Typed but not saved");

      fireEvent.click(within(other).getByRole("button", { name: /Edit Synthetic event 5/ }));
      await answer("Leave without saving");
      expect(screen.queryByTestId("event-edit-form-1")).toBeNull();
      expect(titleIn(screen.getByTestId("event-edit-form-5"))).toBe("Synthetic event 5");
    });

    it("hiding another row while editing leaves the open editor and its fields alone", async () => {
      const updateCuratedEvent = vi.fn(async () => ({
        curated_event: { ...second, active: false },
      }));
      const form = await openDirtyEditor({ updateCuratedEvent });
      fireEvent.click(
        within(screen.getByTestId("event-row-5")).getByRole("button", { name: "Hide" }),
      );
      await waitFor(() => expect(screen.queryByTestId("event-row-5")).toBeNull());
      expect(screen.getByRole("tab", { name: /Upcoming/ }).getAttribute("aria-selected")).toBe(
        "true",
      );
      expect(screen.getByTestId("event-edit-form-1")).toBe(form);
      expect(titleIn(form)).toBe("Typed but not saved");
      expect(
        (
          within(form).getByRole("checkbox", {
            name: /Visible on public site/,
          }) as HTMLInputElement
        ).checked,
      ).toBe(true);
    });

    it("a Hide that finishes after staff opened another event never touches that editor", async () => {
      let finish: (value: { curated_event: AdminCuratedEvent }) => void = () => {};
      const updateCuratedEvent = vi.fn(
        () => new Promise<{ curated_event: AdminCuratedEvent }>((resolve) => (finish = resolve)),
      );
      window.history.replaceState(null, "", "/?section=events&tab=events");
      render(
        <CommunityEventsView
          api={
            {
              ...api(),
              listCuratedEvents: vi.fn().mockResolvedValue({
                curated_events: [upcoming, second],
                branches: BRANCHES,
              }),
              updateCuratedEvent,
              getPhotoPicker: fakeGetPhotoPicker([]),
            } as unknown as AdminApiClient
          }
        />,
      );
      const row = await screen.findByTestId("event-row-1");
      fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
      fireEvent.click(within(row).getByRole("button", { name: "Hide" }));
      // Before the PATCH answers, staff open event 5 instead (nothing unsaved, so no question).
      fireEvent.click(
        within(screen.getByTestId("event-row-5")).getByRole("button", {
          name: /Edit Synthetic event 5/,
        }),
      );
      const form = screen.getByTestId("event-edit-form-5");
      await act(async () => finish({ curated_event: { ...upcoming, active: false } }));

      expect(screen.getByRole("tab", { name: /Upcoming/ }).getAttribute("aria-selected")).toBe(
        "true",
      );
      expect(screen.getByTestId("event-edit-form-5")).toBe(form);
      expect(titleIn(form)).toBe("Synthetic event 5");
      expect(
        (
          within(form).getByRole("checkbox", {
            name: /Visible on public site/,
          }) as HTMLInputElement
        ).checked,
      ).toBe(true);
      expect(window.location.search).not.toContain("event_list=hidden");
    });

    function checkbox(form: HTMLElement, name: RegExp) {
      return (within(form).getByRole("checkbox", { name }) as HTMLInputElement).checked;
    }

    // The question holds what was asked (edit event 5), not a copy of event 5: a change that
    // lands while it is open is what the editor shows after Leave.
    it("Edit asked for while a 21+ change is out opens the event as saved", async () => {
      let finish: (value: { curated_event: AdminCuratedEvent }) => void = () => {};
      const updateCuratedEvent = vi.fn(
        () => new Promise<{ curated_event: AdminCuratedEvent }>((resolve) => (finish = resolve)),
      );
      await openDirtyEditor({ updateCuratedEvent });
      const other = screen.getByTestId("event-row-5");
      fireEvent.click(within(other).getByRole("button", { name: "Mark adults 21+" }));
      fireEvent.click(within(other).getByRole("button", { name: /Edit Synthetic event 5/ }));
      await screen.findByRole("alertdialog");
      await act(async () => finish({ curated_event: { ...second, age_gate_21: true } }));
      await answer("Leave without saving");

      const form = screen.getByTestId("event-edit-form-5");
      expect(checkbox(form, /Adults 21 and over only/)).toBe(true);
      expect(screen.getByRole("tab", { name: /Upcoming/ }).getAttribute("aria-selected")).toBe(
        "true",
      );
      expect(within(screen.getByTestId("event-row-5")).getByText("21+")).toBeTruthy();
    });

    it("Edit asked for while a Hide is out opens the event on its new tab", async () => {
      let finish: (value: { curated_event: AdminCuratedEvent }) => void = () => {};
      const updateCuratedEvent = vi.fn(
        () => new Promise<{ curated_event: AdminCuratedEvent }>((resolve) => (finish = resolve)),
      );
      await openDirtyEditor({ updateCuratedEvent });
      const other = screen.getByTestId("event-row-5");
      fireEvent.click(within(other).getByRole("button", { name: "Hide" }));
      fireEvent.click(within(other).getByRole("button", { name: /Edit Synthetic event 5/ }));
      await screen.findByRole("alertdialog");
      await act(async () => finish({ curated_event: { ...second, active: false } }));
      await answer("Leave without saving");

      const form = screen.getByTestId("event-edit-form-5");
      expect(checkbox(form, /Visible on public site/)).toBe(false);
      expect(screen.getByRole("tab", { name: /Hidden/ }).getAttribute("aria-selected")).toBe(
        "true",
      );
      expect(window.location.search).toContain("event_list=hidden");
    });

    it("keeps each tab in date order after a new event and a new date, whatever the API order", async () => {
      const created = event(7, { title: "Synthetic event 7", starts_at: "2099-07-01T08:00:00Z" });
      const createCuratedEvent = vi.fn(async () => ({ curated_event: created }));
      const updateCuratedEvent = vi.fn(async () => ({
        curated_event: { ...upcoming, starts_at: "2099-12-01T08:00:00Z" },
      }));
      window.history.replaceState(null, "", "/?section=events&tab=events");
      render(
        <CommunityEventsView
          api={
            {
              ...api(),
              // Out of date order on purpose: event 5 (Sep) before event 1 (Aug).
              listCuratedEvents: vi.fn().mockResolvedValue({
                curated_events: [second, upcoming],
                branches: BRANCHES,
              }),
              createCuratedEvent,
              updateCuratedEvent,
              getPhotoPicker: fakeGetPhotoPicker([]),
            } as unknown as AdminApiClient
          }
        />,
      );
      const order = () =>
        screen.getAllByTestId(/^event-row-\d+$/).map((node) => node.dataset.testid);
      await screen.findByTestId("event-row-1");
      expect(order()).toEqual(["event-row-1", "event-row-5"]);

      // A new event in July lands first, not at the end where the list adds it.
      fireEvent.click(screen.getByRole("button", { name: /New Event/ }));
      fireEvent.submit(screen.getByTestId("event-create-form"));
      await waitFor(() => expect(createCuratedEvent).toHaveBeenCalled());
      await waitFor(() => expect(order()).toEqual(["event-row-7", "event-row-1", "event-row-5"]));

      // Event 1 moves to December: it goes last.
      fireEvent.click(
        within(screen.getByTestId("event-row-1")).getByRole("button", {
          name: /Edit Synthetic event 1/,
        }),
      );
      fireEvent.submit(screen.getByTestId("event-edit-form-1"));
      await waitFor(() => expect(updateCuratedEvent).toHaveBeenCalled());
      await waitFor(() => expect(order()).toEqual(["event-row-7", "event-row-5", "event-row-1"]));
    });

    it("a delete that finishes after another event was opened leaves that editor open", async () => {
      let finish: (value: { deleted: true; id: number }) => void = () => {};
      const deleteCuratedEvent = vi.fn(
        () => new Promise<{ deleted: true; id: number }>((resolve) => (finish = resolve)),
      );
      window.history.replaceState(null, "", "/?section=events&tab=events");
      render(
        <CommunityEventsView
          api={
            {
              ...api(),
              listCuratedEvents: vi.fn().mockResolvedValue({
                curated_events: [upcoming, second],
                branches: BRANCHES,
              }),
              deleteCuratedEvent,
              getPhotoPicker: fakeGetPhotoPicker([]),
            } as unknown as AdminApiClient
          }
        />,
      );
      const row = await screen.findByTestId("event-row-1");
      fireEvent.click(within(row).getByRole("button", { name: /Edit Synthetic event 1/ }));
      fireEvent.click(within(row).getByRole("button", { name: /Delete Synthetic event 1/ }));
      fireEvent.click(within(row).getByRole("button", { name: "Confirm delete" }));
      // Before the DELETE answers, staff open event 5.
      fireEvent.click(
        within(screen.getByTestId("event-row-5")).getByRole("button", {
          name: /Edit Synthetic event 5/,
        }),
      );
      const form = screen.getByTestId("event-edit-form-5");
      await act(async () => finish({ deleted: true, id: 1 }));

      expect(screen.queryByTestId("event-row-1")).toBeNull();
      expect(screen.getByTestId("event-edit-form-5")).toBe(form);
      expect(titleIn(form)).toBe("Synthetic event 5");
    });
  });
});

describe("Promotions list", () => {
  function promotion(id: number, status: AdminPromotion["status"], hero = false): AdminPromotion {
    return {
      id,
      slug: `synthetic-promo-${id}`,
      title: `Synthetic promo ${id}`,
      summary: "Synthetic.",
      kicker: "Synthetic",
      timezone: "Pacific/Guam",
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2027-01-01T00:00:00Z",
      status,
      hero_media_id: hero ? 4 : null,
      hero_media: hero
        ? {
            id: 4,
            alt_text: "x",
            usage_scope: "current_guam",
            license_status: "licensed",
            depicts_alcohol_or_tobacco: false,
            needs_supplier_clearance: false,
            url: "https://media.example.test/full.webp",
            thumb_url: PHOTO,
          }
        : null,
      official_rules_markdown: "Rules",
      sase_amoe_instructions: "SASE",
      og_image_approved: false,
      og: { title: "t", description: "d", image_url: null, image_alt: "", default_card: true },
      is_raffle_demo: false,
      active: status !== "inactive",
      is_sample: true,
      brand_ids: [1],
      brands: [
        {
          id: 1,
          name: "Synthetic Lager",
          slug: "synthetic-lager",
          category_slug: "beer",
          brand_family_id: null,
        },
      ],
      created_at: T,
      updated_at: T,
    };
  }

  it("shows Running, Scheduled, Ended and Hidden tabs with plain status, brands and thumbnails", async () => {
    const api = {
      listPromotions: vi.fn().mockResolvedValue({
        promotions: [
          promotion(1, "live", true),
          promotion(2, "scheduled"),
          promotion(3, "ended"),
          promotion(4, "ended"),
          promotion(5, "inactive"),
        ],
        eligible_brands: [],
        hero_media_options: [],
        compliance_template: {
          version: "t",
          placeholders: [],
          mailing_address_placeholder: "",
          official_rules_markdown: "",
          sase_amoe_instructions: "",
        },
        can_manage: true,
      }),
    } as unknown as AdminApiClient;
    render(<PromotionsView api={api} canManage />);
    const running = await screen.findByRole("tab", { name: /Running/ });
    expect(running.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /Ended/ }).textContent).toContain("(2)");
    expect(screen.getAllByTestId("promotion-row")).toHaveLength(1);
    expect(screen.getByTestId("promotion-status-1").textContent).toBe("Running");
    expect(thumbImg("promotion-thumb-1")?.getAttribute("src")).toBe(PHOTO);
    expect(screen.getByTestId("promotion-row").textContent).toContain("Synthetic Lager");

    fireEvent.click(screen.getByRole("tab", { name: /Ended/ }));
    expect(screen.getAllByTestId("promotion-row")).toHaveLength(2);
    expect(screen.getByTestId("promotion-status-3").textContent).toBe("Ended");
    expect(thumbImg("promotion-thumb-3")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Hidden/ }));
    expect(screen.getByTestId("promotion-status-5").textContent).toBe("Hidden");
    expect(screen.queryByText(/^live$|^inactive$/i)).toBeNull();
  });
});

describe("Announcements list", () => {
  function notice(id: number, status: AdminAnnouncement["status"], branchId: number | null) {
    return {
      id,
      title: `Synthetic notice ${id}`,
      body: "Synthetic.",
      cta_label: null,
      cta_url: null,
      branch_id: branchId,
      branch_slug: branchId ? "guam-hq" : null,
      branch_name: branchId ? "Guam Headquarters" : null,
      timezone: "Pacific/Guam",
      starts_at: "2026-12-10T00:00:00Z",
      ends_at: null,
      active: status !== "inactive",
      status,
      publicly_visible: status === "live",
      created_at: T,
      updated_at: T,
    } satisfies AdminAnnouncement;
  }

  it("shows Live, Scheduled, Ended and Hidden tabs with plain status and island names", async () => {
    const me: AdminMeResponse = {
      staff_user: {
        id: 1,
        clerk_user_id: "user_w1",
        email: "w1@example.test",
        full_name: "Synthetic Owner",
        active: true,
        status: "active",
        invited_at: null,
        mfa_required: false,
        mfa_verified_at: null,
        deactivated_at: null,
        roles: [fixtureAssignment("owner", { id: 1 })],
        created_at: T,
        updated_at: T,
      },
      mfa_required: false,
      mfa_verified: false,
      permissions: permissionMap({ "ambros.announcements": EVERYWHERE }),
      permitted_sections: ["dashboard", "announcements"],
    };
    const api = {
      listAnnouncements: vi.fn().mockResolvedValue({
        announcements: [
          notice(1, "live", null),
          notice(2, "scheduled", 1),
          notice(3, "expired", 1),
          notice(4, "inactive", 1),
          { ...notice(5, "live", 1), publicly_visible: false },
        ],
        branches: BRANCHES,
        manageable_branches: BRANCHES,
        can_manage_global: true,
      }),
    } as unknown as AdminApiClient;
    render(<BranchesAnnouncementsView api={api} me={me} mode="announcements_only" />);

    const live = await screen.findByRole("tab", { name: /Live/ });
    expect(live.getAttribute("aria-selected")).toBe("true");
    expect(live.textContent).toContain("(2)");
    expect(screen.getAllByTestId(/^announcement-row-/)).toHaveLength(2);
    expect(screen.getByTestId("announcement-status-1").textContent).toBe("Live now");
    expect(screen.getByTestId("announcement-row-1").textContent).toContain("All islands");
    // Running, but its island is hidden, so the site doesn't show it.
    expect(screen.getByTestId("announcement-status-5").textContent).toBe("Hidden island");
    expect(screen.queryByTestId("announcement-row-3")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Ended/ }));
    expect(screen.getByTestId("announcement-status-3").textContent).toBe("Ended");
    expect(screen.getByTestId("announcement-row-3").textContent).toContain("Guam Headquarters");
    expect(screen.getByTestId("announcement-row-3").textContent).not.toContain("Pacific/Guam");
    expect(screen.queryByText(/^expired$/i)).toBeNull();
  });
});

describe("Contact desks list", () => {
  const desk: AdminContactDesk = {
    id: 5,
    slug: "synthetic-desk",
    name: "Synthetic wholesale desk",
    branch_id: 1,
    branch: { slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU" },
    brand_category_slugs: ["non-alcoholic"],
    description: null,
    hours_text: null,
    phone: "+1 (671) 000-0202",
    whatsapp_e164: null,
    email: "wholesale@example.test",
    uses_main_line: false,
    main_line_phone: null,
    display_contact_name: null,
    is_demo_placeholder: false,
    position: 1,
    active: false,
    created_at: T,
    updated_at: T,
  };

  it("makes the phone and email tap-to-call and tap-to-email, with division names", async () => {
    const api = {
      listContactDesks: vi.fn().mockResolvedValue({
        contact_desks: [desk],
        branches: [{ id: 1, slug: "guam-hq", name: "Guam Headquarters", phone: null }],
        brand_categories: [
          { slug: "non-alcoholic", name: "Non-Alcoholic Beverages", regulated_category: false },
        ],
        can_manage_all_branches: true,
      }),
    } as unknown as AdminApiClient;
    render(<ContactDesksView api={api} />);
    const row = await screen.findByTestId("admin-desk-synthetic-desk");
    const call = within(row).getByRole("link", { name: /Call Synthetic wholesale desk/ });
    expect(call.getAttribute("href")).toBe("tel:+16710000202");
    const email = within(row).getByRole("link", { name: /Email Synthetic wholesale desk/ });
    expect(email.getAttribute("href")).toBe("mailto:wholesale@example.test");
    expect(row.textContent).toContain("Non-Alcoholic Beverages");
    expect(row.textContent).not.toContain("non-alcoholic");
    expect(row.textContent).toContain("Hidden");
  });

  it("escapes an address with # or ?, and shows text it can't call or email as plain text", async () => {
    const odd: AdminContactDesk = {
      ...desk,
      phone: "Ask at the front counter",
      email: "orders#desk?x@example.test",
      uses_main_line: true,
      main_line_phone: "Front desk",
    };
    const noLine: AdminContactDesk = {
      ...desk,
      id: 6,
      slug: "synthetic-desk-two",
      name: "Synthetic second desk",
      phone: null,
      email: "not-an-email",
      uses_main_line: true,
      main_line_phone: null,
    };
    const api = {
      listContactDesks: vi.fn().mockResolvedValue({
        contact_desks: [odd, noLine],
        branches: [{ id: 1, slug: "guam-hq", name: "Guam Headquarters", phone: null }],
        brand_categories: [],
        can_manage_all_branches: true,
      }),
    } as unknown as AdminApiClient;
    render(<ContactDesksView api={api} />);
    const row = await screen.findByTestId("admin-desk-synthetic-desk");
    expect(within(row).getByRole("link", { name: /Email/ }).getAttribute("href")).toBe(
      "mailto:orders%23desk%3Fx@example.test",
    );
    expect(within(row).queryByRole("link", { name: /Call/ })).toBeNull();
    expect(row.textContent).toContain("Phone: Ask at the front counter");
    expect(row.textContent).toContain("Main line: Front desk");
    expect(row.textContent).not.toContain("the island has no phone yet");

    const second = screen.getByTestId("admin-desk-synthetic-desk-two");
    expect(within(second).queryByRole("link")).toBeNull();
    expect(second.textContent).toContain("Email: not-an-email");
    expect(second.textContent).toContain("Main line (the island has no phone yet)");
  });
});

describe("ListThumb", () => {
  it("swaps a picture that fails to load for the placeholder", () => {
    render(<ListThumb src="https://media.example.test/missing.webp" data-testid="thumb" />);
    const img = thumbImg("thumb")!;
    expect(screen.getByTestId("thumb").getAttribute("data-empty")).toBeNull();
    fireEvent.error(img);
    expect(thumbImg("thumb")).toBeNull();
    expect(screen.getByTestId("thumb").getAttribute("data-empty")).toBe("true");
    expect(screen.getByTestId("thumb").textContent).toBe("No photo yet");
  });

  it("tries a new picture after an old one failed", () => {
    const { rerender } = render(
      <ListThumb src="https://media.example.test/a.webp" data-testid="thumb" />,
    );
    fireEvent.error(thumbImg("thumb")!);
    rerender(<ListThumb src="https://media.example.test/b.webp" data-testid="thumb" />);
    expect(thumbImg("thumb")?.getAttribute("src")).toBe("https://media.example.test/b.webp");
  });
});

describe("TabRow", () => {
  function Tabs() {
    const [value, setValue] = useState<"a" | "b" | "c">("a");
    return (
      <TabRow
        label="Which"
        items={[
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
          { value: "c", label: "Gamma" },
        ]}
        value={value}
        onSelect={setValue}
      >
        {value === "c" ? <p>Nothing in Gamma yet.</p> : <p>Rows for {value}</p>}
      </TabRow>
    );
  }

  it("shows the selected tab's content in a tab panel that every tab controls", () => {
    render(<Tabs />);
    const tabs = screen.getAllByRole("tab");
    const panel = screen.getByRole("tabpanel");
    expect(panel.id).not.toBe("");
    for (const tab of tabs) expect(tab.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[0]!.id);
    expect(screen.getByRole("tabpanel", { name: "Alpha" }).textContent).toBe("Rows for a");

    // The empty state is the panel's content too, named by its tab.
    fireEvent.click(tabs[2]!);
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[2]!.id);
    expect(screen.getByRole("tabpanel", { name: "Gamma" }).textContent).toBe(
      "Nothing in Gamma yet.",
    );
  });

  it("each list screen's empty state sits inside its tab panel", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    render(
      <CommunityEventsView
        api={
          {
            listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
            listCuratedEvents: vi.fn().mockResolvedValue({
              curated_events: [
                {
                  id: 9,
                  slug: "synthetic-past",
                  title: "Synthetic past",
                  site_scope: "ambros",
                  timezone: "Pacific/Guam",
                  starts_at: "2020-01-01T08:00:00Z",
                  ends_at: null,
                  venue: null,
                  summary: "Synthetic.",
                  rules_pdf_url: null,
                  partner_link_url: null,
                  source_kind: "curated",
                  age_gate_21: false,
                  branch_id: null,
                  media_id: null,
                  is_sample: true,
                  active: true,
                  created_at: T,
                  updated_at: T,
                },
              ],
              branches: BRANCHES,
            }),
          } as unknown as AdminApiClient
        }
      />,
    );
    await screen.findByTestId("event-row-9");
    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/ }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByTestId("events-tab-empty")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Upcoming/ }).getAttribute("aria-controls")).toBe(
      panel.id,
    );
  });

  it("moves focus with the arrow keys, Home and End, wrapping at the ends", () => {
    render(<Tabs />);
    const [alpha, beta, gamma] = screen.getAllByRole("tab");
    alpha!.focus();
    fireEvent.keyDown(alpha!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(beta!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(alpha);
    fireEvent.keyDown(alpha!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(gamma);
    fireEvent.keyDown(gamma!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(alpha);
    fireEvent.keyDown(alpha!, { key: "End" });
    expect(document.activeElement).toBe(gamma);
    fireEvent.keyDown(gamma!, { key: "Home" });
    expect(document.activeElement).toBe(alpha);
    // Only the selected tab is in the Tab order; choosing one selects it.
    expect(alpha!.tabIndex).toBe(0);
    expect(beta!.tabIndex).toBe(-1);
    fireEvent.click(beta!);
    expect(beta!.getAttribute("aria-selected")).toBe("true");
  });
});
