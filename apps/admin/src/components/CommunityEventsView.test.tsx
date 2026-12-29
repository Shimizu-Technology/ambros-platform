// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CommunityEventsView } from "./CommunityEventsView";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminCuratedEvent, PhotoPickerQuery, PhotoPickerResponse } from "../types/admin";
import { EVERYWHERE, permissionMap } from "../test/roleFixtures";
import { fakeGetPhotoPicker, pickerOption, pickerResponse } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  while (scrollLockCount() > 0) unlockScroll();
});

/** Opens the picker in `field` and chooses a photo by its description. */
async function choosePhoto(field: HTMLElement, alt: string) {
  fireEvent.click(within(field).getByRole("button", { name: /Choose photo|Change photo/ }));
  const dialog = await screen.findByTestId("photo-picker-dialog");
  const grid = await within(dialog).findByTestId("photo-picker-grid");
  fireEvent.click(within(grid).getByRole("button", { name: new RegExp(alt) }));
  await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
}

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

describe("CommunityEventsView giveaway flag (p2.02)", () => {
  const giveawayEvent: AdminCuratedEvent = {
    id: 21,
    slug: "cg-spin-night",
    title: "Spin night",
    site_scope: "current",
    timezone: "Pacific/Guam",
    starts_at: "2027-01-10T09:00:00Z",
    ends_at: null,
    venue: null,
    summary: "Synthetic giveaway night.",
    rules_pdf_url: null,
    partner_link_url: null,
    source_kind: "curated",
    age_gate_21: false,
    giveaway: true,
    no_alcohol_served: false,
    branch_id: null,
    media_id: null,
    is_sample: false,
    active: true,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };

  function setup() {
    const updateCuratedEvent = vi.fn(async (_id: number, payload: Record<string, unknown>) => ({
      curated_event: { ...giveawayEvent, ...payload },
    }));
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi
        .fn()
        .mockResolvedValue({ curated_events: [giveawayEvent], branches: [] }),
      updateCuratedEvent,
    } as unknown as AdminApiClient;
    render(
      <CommunityEventsView
        api={api}
        me={{ permissions: permissionMap({ "current.events": EVERYWHERE }) }}
      />,
    );
    return updateCuratedEvent;
  }

  async function openEdit() {
    const row = await screen.findByTestId("event-row-21");
    fireEvent.click(within(row).getByRole("button", { name: "Edit Spin night" }));
    return screen.getByRole("checkbox", { name: /Has a giveaway/ }) as HTMLInputElement;
  }

  it("keeps giveaway true through an unrelated edit", async () => {
    const update = setup();
    const box = await openEdit();
    expect(box.checked).toBe(true);
    fireEvent.change(screen.getByDisplayValue("Spin night"), { target: { value: "Spin night 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Event" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![1]).toMatchObject({
      title: "Spin night 2",
      giveaway: true,
      no_alcohol_served: null,
    });
  });

  it("adds and clears the no-alcohol notice independently of the age restriction", async () => {
    const update = setup();
    for (const value of [true, null]) {
      await openEdit();
      const box = screen.getByRole("checkbox", { name: /No alcohol served/ }) as HTMLInputElement;
      expect(box.checked).toBe(value === null);
      fireEvent.click(box);
      fireEvent.click(screen.getByRole("button", { name: "Save Event" }));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(value ? 1 : 2));
      expect(update.mock.calls.at(-1)![1]).toMatchObject({
        no_alcohol_served: value,
        age_gate_21: false,
      });
    }
  });

  it("saves both checkbox values", async () => {
    const update = setup();
    const box = await openEdit();
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save Event" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![1]).toMatchObject({ giveaway: false });

    // The saved row now says false; turning it back on saves true.
    const again = await openEdit();
    expect(again.checked).toBe(false);
    fireEvent.click(again);
    expect(again.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save Event" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]![1]).toMatchObject({ giveaway: true });
  });
});

describe("Community initiatives order (admin UX slice 1d)", () => {
  const initiative = (id: number, title: string) => ({
    id,
    slug: `synthetic-${id}`,
    title,
    metric_highlight: null,
    body: "Synthetic body.",
    media_id: null,
    sort_order: id * 10,
    active: true,
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
  });

  it("moves an initiative with one reorder request and has no Sort Order field", async () => {
    const first = initiative(1, "Synthetic First");
    const second = initiative(2, "Synthetic Second");
    const api = {
      ...mockApi(),
      listCommunityInitiatives: vi
        .fn()
        .mockResolvedValue({ community_initiatives: [first, second] }),
      reorderCommunityInitiatives: vi
        .fn()
        .mockResolvedValue({ community_initiatives: [second, first] }),
      updateCommunityInitiative: vi.fn(),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={api} />);

    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic Second up" }));
    await waitFor(() =>
      expect(api.reorderCommunityInitiatives).toHaveBeenCalledWith([2, 1], [1, 2]),
    );
    expect(api.reorderCommunityInitiatives).toHaveBeenCalledTimes(1);
    expect(api.updateCommunityInitiative).not.toHaveBeenCalled();
    // After the save settles, the saved order is still what the list shows.
    await waitFor(() =>
      expect(
        screen.getByRole("list", { name: "Community initiatives order" }).getAttribute("aria-busy"),
      ).toBeNull(),
    );
    expect(screen.getAllByTestId(/^initiative-row-/).map((row) => row.dataset.testid)).toEqual([
      "initiative-row-2",
      "initiative-row-1",
    ]);

    fireEvent.click(screen.getByRole("button", { name: /New Initiative/ }));
    const form = screen.getByTestId("initiative-create-form");
    expect(form.textContent).not.toMatch(/Sort Order/i);
    expect(within(form).queryByRole("spinbutton")).toBeNull();
  });
});

describe("a Community reorder reply never undoes a create made while it was out", () => {
  it("keeps an initiative created while the move was saving", async () => {
    const make = (id: number, title: string) => ({
      id,
      slug: `synthetic-${id}`,
      title,
      metric_highlight: null,
      body: "Synthetic body.",
      media_id: null,
      sort_order: id * 10,
      active: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    });
    const first = make(1, "Synthetic First");
    const second = make(2, "Synthetic Second");
    let finish: (value: unknown) => void = () => {};
    const api = {
      ...mockApi(),
      listCommunityInitiatives: vi
        .fn()
        .mockResolvedValue({ community_initiatives: [first, second] }),
      reorderCommunityInitiatives: vi.fn(() => new Promise((resolve) => (finish = resolve))),
      createCommunityInitiative: vi
        .fn()
        .mockResolvedValue({ community_initiative: make(3, "Synthetic Third") }),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={api} />);

    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic Second up" }));
    fireEvent.click(screen.getByRole("button", { name: /New Initiative/ }));
    fireEvent.submit(screen.getByTestId("initiative-create-form"));
    await waitFor(() => expect(screen.getByTestId("initiative-row-3")).toBeTruthy());

    await act(async () => finish({ community_initiatives: [second, first] }));
    expect(screen.getAllByTestId(/^initiative-row-/).map((row) => row.dataset.testid)).toEqual([
      "initiative-row-2",
      "initiative-row-1",
      "initiative-row-3",
    ]);
  });
});

describe("Community late replies (CodeRabbit round 2)", () => {
  const make = (id: number, title: string) => ({
    id,
    slug: `synthetic-${id}`,
    title,
    metric_highlight: null,
    body: "Synthetic body.",
    media_id: null,
    sort_order: id * 10,
    active: true,
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
  });
  const rows = () => screen.getAllByTestId(/^initiative-row-/).map((row) => row.dataset.testid);

  it("a reply from before a tab switch can't replace a newer move made after it", async () => {
    const [a, b, c] = [make(1, "Synthetic A"), make(2, "Synthetic B"), make(3, "Synthetic C")];
    let finishFirst: (value: unknown) => void = () => {};
    const api = {
      ...mockApi(),
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [a, b, c] }),
      reorderCommunityInitiatives: vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
        .mockResolvedValue({ community_initiatives: [b, a, c] }),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={api} />);

    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic C up" }));
    fireEvent.click(screen.getByRole("tab", { name: /Curated Events/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic B up" }));
    await waitFor(() =>
      expect(rows()).toEqual(["initiative-row-2", "initiative-row-1", "initiative-row-3"]),
    );

    await act(async () => finishFirst({ community_initiatives: [a, c, b] }));
    expect(rows()).toEqual(["initiative-row-2", "initiative-row-1", "initiative-row-3"]);
  });

  it("a conflict reload that read the list before a create doesn't remove the new initiative", async () => {
    const [a, b] = [make(1, "Synthetic A"), make(2, "Synthetic B")];
    const created = make(3, "Synthetic Created");
    let finishReload: (value: unknown) => void = () => {};
    const listCommunityInitiatives = vi
      .fn()
      .mockResolvedValueOnce({ community_initiatives: [a, b] })
      .mockImplementationOnce(() => new Promise((resolve) => (finishReload = resolve)))
      .mockResolvedValue({ community_initiatives: [b, a, created] });
    const api = {
      ...mockApi(),
      listCommunityInitiatives,
      reorderCommunityInitiatives: vi
        .fn()
        .mockRejectedValue(
          new AdminApiError({ status: 409, error: "conflict", code: "list_changed", message: "x" }),
        ),
      createCommunityInitiative: vi.fn().mockResolvedValue({ community_initiative: created }),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={api} />);

    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic B up" }));
    await waitFor(() => expect(listCommunityInitiatives).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: /New Initiative/ }));
    fireEvent.submit(screen.getByTestId("initiative-create-form"));
    await waitFor(() => expect(screen.getByTestId("initiative-row-3")).toBeTruthy());

    // The reload read the list before the create; it is dropped and fetched again.
    await act(async () => finishReload({ community_initiatives: [b, a] }));
    await waitFor(() => expect(listCommunityInitiatives).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(rows()).toEqual(["initiative-row-2", "initiative-row-1", "initiative-row-3"]),
    );
  });
});

describe("Community and event photos (slice M3)", () => {
  const LAGER = pickerOption(61, { alt_text: "Synthetic lager toast" });

  it("chooses an event photo from the event or 21+ event slot, clearing one the new setting can't use", async () => {
    const getPhotoPicker = fakeGetPhotoPicker([], {
      event_21: [LAGER, pickerOption(62, { alt_text: "Synthetic crowd" })],
      event: [
        pickerOption(62, { alt_text: "Synthetic crowd" }),
        { ...LAGER, eligible: false, reasons: ["It shows alcohol or tobacco."] },
      ],
    });
    const createCuratedEvent = vi.fn(async (payload: Record<string, unknown>) => ({
      curated_event: { id: 90, ...payload },
    }));
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [], branches: [] }),
      createCuratedEvent,
      getPhotoPicker,
    } as unknown as AdminApiClient;
    render(
      <CommunityEventsView
        api={api}
        me={{ permissions: permissionMap({ "current.events": EVERYWHERE }) }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /New Event/ }));
    const field = screen.getByTestId("event-photo");
    const adults = screen.getByRole("checkbox", { name: /Adults 21 and over only/ });

    // All ages: the plain event slot.
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    await screen.findByTestId("photo-picker-grid");
    expect(getPhotoPicker).toHaveBeenLastCalledWith(expect.objectContaining({ slot: "event" }));
    fireEvent.click(
      within(screen.getByTestId("photo-picker-dialog")).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());

    // 21+: the event_21 slot offers the alcohol photo.
    fireEvent.click(adults);
    await choosePhoto(field, "Synthetic lager toast");
    expect(getPhotoPicker).toHaveBeenCalledWith(expect.objectContaining({ slot: "event_21" }));
    expect(within(field).getByTestId("event-photo-current").textContent).toBe(
      "Synthetic lager toast",
    );

    // Back to all ages: the photo can't stay, and the form says why.
    fireEvent.click(adults);
    const cleared = await within(field).findByTestId("event-photo-cleared");
    expect(cleared.textContent).toContain("It shows alcohol or tobacco.");
    expect(within(field).getByTestId("event-photo-current").textContent).toBe("No photo");
    expect(getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "event", includeId: 61 }),
    );
  });

  it("saves a community initiative's photo from the community slot", async () => {
    const getPhotoPicker = fakeGetPhotoPicker([
      pickerOption(71, { alt_text: "Synthetic cleanup" }),
    ]);
    const createCommunityInitiative = vi.fn(async (payload: Record<string, unknown>) => ({
      community_initiative: { id: 5, sort_order: 10, ...payload },
    }));
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [], branches: [] }),
      createCommunityInitiative,
      getPhotoPicker,
    } as unknown as AdminApiClient;
    render(
      <CommunityEventsView
        api={api}
        me={{ permissions: permissionMap({ "ambros.community": EVERYWHERE }) }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /New Initiative/ }));
    const form = screen.getByTestId("initiative-create-form");
    await choosePhoto(within(form).getByTestId("initiative-photo"), "Synthetic cleanup");
    expect(getPhotoPicker).toHaveBeenCalledWith(expect.objectContaining({ slot: "community" }));
    fireEvent.change(within(form).getByLabelText(/Title/), { target: { value: "Cleanup" } });
    fireEvent.change(within(form).getByLabelText(/Body|Story|Description/), {
      target: { value: "Synthetic body." },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(createCommunityInitiative).toHaveBeenCalledWith(
        expect.objectContaining({ media_id: 71 }),
      ),
    );
  });
});

describe("Event photo checks hold Save (Gemini re-review)", () => {
  const LAGER = pickerOption(61, { alt_text: "Synthetic lager toast" });
  const adultsEvent: AdminCuratedEvent = {
    id: 31,
    slug: "cg-lager-night",
    title: "Lager night",
    site_scope: "current",
    timezone: "Pacific/Guam",
    starts_at: "2027-01-10T09:00:00Z",
    ends_at: null,
    venue: null,
    summary: "Synthetic lager night.",
    rules_pdf_url: null,
    partner_link_url: null,
    source_kind: "curated",
    age_gate_21: true,
    giveaway: false,
    branch_id: null,
    media_id: 61,
    is_sample: false,
    active: true,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function setup(allAges: (query: PhotoPickerQuery) => Promise<PhotoPickerResponse>) {
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) =>
      query.slot === "event_21"
        ? pickerResponse([LAGER, pickerOption(62, { alt_text: "Synthetic crowd" })], query.slot)
        : allAges(query),
    );
    const updateCuratedEvent = vi.fn(async (_id: number, payload: Record<string, unknown>) => ({
      curated_event: { ...adultsEvent, ...payload },
    }));
    const api = {
      listCommunityInitiatives: vi.fn().mockResolvedValue({ community_initiatives: [] }),
      listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [adultsEvent], branches: [] }),
      updateCuratedEvent,
      getPhotoPicker,
    } as unknown as AdminApiClient;
    render(
      <CommunityEventsView
        api={api}
        me={{ permissions: permissionMap({ "current.events": EVERYWHERE }) }}
      />,
    );
    return { updateCuratedEvent };
  }

  async function openEdit() {
    const row = await screen.findByTestId("event-row-31");
    fireEvent.click(within(row).getByRole("button", { name: "Edit Lager night" }));
    await within(screen.getByTestId("event-photo")).findByText("Synthetic lager toast");
  }

  const saveButton = () => screen.getByRole("button", { name: "Save Event" }) as HTMLButtonElement;

  it("disables Save Event while the 21+ check is out and after it failed, until Check again answers", async () => {
    const first = deferred<PhotoPickerResponse>();
    let calls = 0;
    const { updateCuratedEvent } = setup(() => {
      calls += 1;
      return calls === 1
        ? first.promise
        : Promise.resolve(
            pickerResponse(
              [{ ...LAGER, eligible: false, reasons: ["It shows alcohol or tobacco."] }],
              "event",
            ),
          );
    });
    await openEdit();
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: /Adults 21 and over only/ }));
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(updateCuratedEvent).not.toHaveBeenCalled();

    first.reject(new Error("offline"));
    const failed = await screen.findByTestId("event-photo-check-failed");
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(within(failed).getByRole("button", { name: "Check again" }));
    expect(await screen.findByTestId("event-photo-cleared")).toBeTruthy();
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(updateCuratedEvent).toHaveBeenCalledWith(
        31,
        expect.objectContaining({ age_gate_21: false, media_id: null }),
      ),
    );
  });

  it("unblocks Save when the form closes mid-check, and the old check never clears the next form's photo", async () => {
    const pending = deferred<PhotoPickerResponse>();
    let calls = 0;
    setup((query) => {
      calls += 1;
      return calls === 1
        ? pending.promise
        : Promise.resolve(
            pickerResponse([pickerOption(62, { alt_text: "Synthetic crowd" })], query.slot),
          );
    });
    await openEdit();
    fireEvent.click(screen.getByRole("checkbox", { name: /Adults 21 and over only/ }));
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: /New Event/ }));
    expect(saveButton().disabled).toBe(false);
    const field = screen.getByTestId("event-photo");
    fireEvent.click(within(field).getByRole("button", { name: /Choose photo/ }));
    const grid = await screen.findByTestId("photo-picker-grid");
    fireEvent.click(within(grid).getByRole("button", { name: /Synthetic crowd/ }));
    await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());

    pending.resolve(
      pickerResponse(
        [{ ...LAGER, eligible: false, reasons: ["It shows alcohol or tobacco."] }],
        "event",
      ),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(within(field).getByTestId("event-photo-current").textContent).toBe("Synthetic crowd");
    expect(within(field).queryByTestId("event-photo-cleared")).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });
});
