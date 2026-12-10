// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminContactDesk, AdminContactDesksResponse } from "../types/admin";
import { ContactDesksView } from "./ContactDesksView";
import { HistoryMilestonesView } from "./HistoryMilestonesView";
import { LeadershipView } from "./LeadershipView";
import { CommunityEventsView } from "./CommunityEventsView";
import { uniqueSlug } from "../lib/slug";
import { EVERYWHERE, branchScope } from "../test/roleFixtures";

afterEach(cleanup);

describe("uniqueSlug", () => {
  it("keeps a long duplicate within 80 characters including its suffix", () => {
    const long = "a".repeat(79);
    const slug = uniqueSlug(long, [{ slug: long }]);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-2")).toBe(true);
    expect(uniqueSlug(long, [{ slug: long }, { slug }])).toMatch(/-3$/);
  });
});

describe("HistoryMilestonesView photo library", () => {
  it("shows a photo-load error with a retry that keeps the draft", async () => {
    const milestone = {
      id: 1,
      year_label: "1974",
      era_slug: "synthetic-stop",
      stop_location: "Synthetic Hub",
      title: "Synthetic stop",
      body: "Synthetic body.",
      media_id: null,
      media: null,
      photo_media_id: null,
      photo: null,
      facts: [],
      sort_order: 10,
      active: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    };
    const photo = {
      id: 42,
      object_key: "poc-v1/synthetic/photo.jpg",
      public_url: null,
      url: null,
      alt_text: "Synthetic open-safe photo",
      license_status: "needs_rights" as const,
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      shows_minors: false,
      usage_scope: "open_corporate" as const,
      serveable_in_current_mode: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    };
    let photoCalls = 0;
    const api = {
      listHistoryMilestones: vi.fn().mockResolvedValue({ history_milestones: [milestone] }),
      listMediaAssets: vi.fn(async (options?: { eligibleFor?: string }) => {
        if (options?.eligibleFor !== "open_page") return { media_assets: [] };
        photoCalls += 1;
        if (photoCalls === 1) throw new Error("offline");
        return { media_assets: [photo] };
      }),
    } as unknown as AdminApiClient;

    render(<HistoryMilestonesView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic stop" }));
    const form = screen.getByTestId("inline-edit-milestone-form");
    const error = within(form).getByTestId("milestone-photo-load-error");
    expect(error.textContent).toMatch(/draft is kept/);

    const title = within(form).getByPlaceholderText("Concise milestone headline");
    fireEvent.change(title, { target: { value: "Draft title in progress" } });
    fireEvent.click(within(error).getByRole("button", { name: "Retry photos" }));

    await waitFor(() =>
      expect(within(form).queryByTestId("milestone-photo-load-error")).toBeNull(),
    );
    expect((title as HTMLInputElement).value).toBe("Draft title in progress");
    expect(within(form).getByRole("option", { name: /Synthetic open-safe photo/ })).toBeTruthy();
  });
});

const DESK: AdminContactDesk = {
  id: 5,
  slug: "synthetic-desk",
  name: "Synthetic Saipan Desk",
  branch_id: 2,
  branch: { slug: "saipan-marpac", name: "Synthetic Saipan", territory_code: "MP" },
  brand_category_slugs: [],
  description: null,
  hours_text: null,
  phone: null,
  whatsapp_e164: null,
  email: "desk@example.test",
  uses_main_line: true,
  main_line_phone: "+1 (670) 000-1974",
  display_contact_name: null,
  is_demo_placeholder: true,
  position: 10,
  active: true,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
};

function deskApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  const response: AdminContactDesksResponse = {
    contact_desks: [DESK],
    branches: [
      { id: 2, slug: "saipan-marpac", name: "Synthetic Saipan", phone: "+1 (670) 000-1974" },
    ],
    brand_categories: [
      { slug: "beer", name: "Beer", regulated_category: true },
      { slug: "non-alcoholic", name: "Non-Alcoholic", regulated_category: false },
    ],
    can_manage_all_branches: false,
  };
  return {
    listContactDesks: vi.fn().mockResolvedValue(response),
    createContactDesk: vi.fn().mockResolvedValue({ contact_desk: { ...DESK, id: 6 } }),
    updateContactDesk: vi.fn().mockResolvedValue({ contact_desk: DESK }),
    deleteContactDesk: vi.fn().mockResolvedValue({ deleted: true, id: 5 }),
    ...overrides,
  } as unknown as AdminApiClient;
}

describe("ContactDesksView", () => {
  it("lists a branch manager's own desks and creates a desk with a branch-qualified slug", async () => {
    const api = deskApi();
    render(<ContactDesksView api={api} />);
    const row = await screen.findByTestId("admin-desk-synthetic-desk");
    expect(row.textContent).toContain("demo number");
    expect(row.textContent).toContain("Main line +1 (670) 000-1974");
    expect(screen.getByText(/manage your own branch's desks/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /New desk/ }));
    const form = screen.getByTestId("contact-desk-form");
    fireEvent.change(within(form).getByPlaceholderText(/Paper, Cleaning/), {
      target: { value: "Paper, Cleaning & Hygiene" },
    });
    fireEvent.click(within(form).getByLabelText(/Non-Alcoholic/));
    fireEvent.submit(form);

    await waitFor(() => expect(api.createContactDesk).toHaveBeenCalled());
    expect(api.createContactDesk).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Paper, Cleaning & Hygiene",
        slug: "saipan-marpac-paper-cleaning-hygiene",
        branch_id: 2,
        brand_category_slugs: ["non-alcoholic"],
      }),
    );
  });

  it("shows the API's 403 or 422 message in the form", async () => {
    const api = deskApi({
      updateContactDesk: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "forbidden",
          code: "branch_scope_forbidden",
          message: "You can only manage contact desks for your own branch.",
        }),
      ),
    });
    render(<ContactDesksView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic Saipan Desk" }));
    fireEvent.submit(screen.getByTestId("contact-desk-form"));
    expect((await screen.findByTestId("contact-desk-form-error")).textContent).toContain(
      "your own branch",
    );
  });
});

describe("LeadershipView", () => {
  it("offers only open-safe portraits and surfaces a 422 refusal", async () => {
    const api = {
      listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: [] }),
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
      createLeadershipProfile: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "validation_failed",
          message: "Photo media cannot show minors on a leadership profile (open page)",
        }),
      ),
    } as unknown as AdminApiClient;
    render(<LeadershipView api={api} />);
    await waitFor(() =>
      expect(api.listMediaAssets).toHaveBeenCalledWith({ eligibleFor: "open_page" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Add a leader/ }));
    const form = screen.getByTestId("leadership-form");
    const inputs = within(form).getAllByRole("textbox");
    fireEvent.change(inputs[0]!, { target: { value: "Synthetic Leader" } });
    fireEvent.change(inputs[1]!, { target: { value: "General Manager" } });
    fireEvent.submit(form);
    expect((await screen.findByTestId("leadership-form-error")).textContent).toContain(
      "cannot show minors",
    );
    expect(api.createLeadershipProfile).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "synthetic-leader", photo_media_id: null }),
    );
  });

  it("gives a second leader with the same name a unique slug, and offers a photo retry", async () => {
    const existing = {
      id: 1,
      slug: "synthetic-leader",
      name: "Synthetic Leader",
      title: "General Manager",
      generation_label: null,
      photo_media_id: null,
      photo: null,
      position: 10,
      active: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    };
    const listMediaAssets = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ media_assets: [] });
    const api = {
      listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: [existing] }),
      listMediaAssets,
      createLeadershipProfile: vi.fn().mockResolvedValue({ leadership_profile: existing }),
    } as unknown as AdminApiClient;
    render(<LeadershipView api={api} />);
    await screen.findByTestId("admin-leader-synthetic-leader");

    fireEvent.click(screen.getByRole("button", { name: /Add a leader/ }));
    const error = await screen.findByTestId("leadership-media-error");
    fireEvent.click(within(error).getByRole("button", { name: "Retry photos" }));
    await waitFor(() => expect(screen.queryByTestId("leadership-media-error")).toBeNull());

    const form = screen.getByTestId("leadership-form");
    const inputs = within(form).getAllByRole("textbox");
    fireEvent.change(inputs[0]!, { target: { value: "Synthetic Leader" } });
    fireEvent.change(inputs[1]!, { target: { value: "Branch Manager" } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(api.createLeadershipProfile).toHaveBeenCalledWith(
        expect.objectContaining({ slug: "synthetic-leader-2" }),
      ),
    );
  });
});

const LEADER = {
  slug: "synthetic-leader",
  title: "General Manager",
  generation_label: null,
  photo_media_id: null,
  photo: null,
  active: true,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
};
const LEADERS = [
  { ...LEADER, id: 1, slug: "synthetic-ana", name: "Synthetic Ana", position: 10 },
  { ...LEADER, id: 2, slug: "synthetic-ben", name: "Synthetic Ben", position: 20 },
];

describe("reordering instead of number fields (admin UX slice 1d)", () => {
  it("Leadership has no Position field and saves a move with one reorder request", async () => {
    const api = {
      listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: LEADERS }),
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
      reorderLeadershipProfiles: vi.fn().mockResolvedValue({
        leadership_profiles: [LEADERS[1], LEADERS[0]],
      }),
      updateLeadershipProfile: vi.fn(),
      createLeadershipProfile: vi.fn().mockResolvedValue({ leadership_profile: LEADERS[0] }),
    } as unknown as AdminApiClient;
    render(<LeadershipView api={api} />);
    await screen.findByTestId("admin-leader-synthetic-ben");

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Ben up" }));
    await waitFor(() => expect(api.reorderLeadershipProfiles).toHaveBeenCalledWith([2, 1], [1, 2]));
    expect(api.reorderLeadershipProfiles).toHaveBeenCalledTimes(1);
    expect(api.updateLeadershipProfile).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getAllByTestId(/^admin-leader-/).map((row) => row.dataset.testid)).toEqual([
        "admin-leader-synthetic-ben",
        "admin-leader-synthetic-ana",
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: /Add a leader/ }));
    const form = screen.getByTestId("leadership-form");
    expect(form.textContent).not.toMatch(/Position/);
    expect(within(form).queryByRole("spinbutton")).toBeNull();
    const inputs = within(form).getAllByRole("textbox");
    fireEvent.change(inputs[0]!, { target: { value: "Synthetic Cy" } });
    fireEvent.change(inputs[1]!, { target: { value: "Director" } });
    fireEvent.submit(form);
    await waitFor(() => expect(api.createLeadershipProfile).toHaveBeenCalled());
    expect(
      (api.createLeadershipProfile as ReturnType<typeof vi.fn>).mock.calls[0]![0],
    ).not.toHaveProperty("position");
  });

  it("Leadership reloads the list and says so in plain words when another tab moved it", async () => {
    // The reload after the conflict takes a real network wait, not a microtask.
    const listLeadershipProfiles = vi
      .fn()
      .mockResolvedValueOnce({ leadership_profiles: LEADERS })
      .mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ leadership_profiles: [LEADERS[1], LEADERS[0]] }), 50),
          ),
      );
    const api = {
      listLeadershipProfiles,
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
      reorderLeadershipProfiles: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 409,
          error: "conflict",
          code: "list_changed",
          message:
            "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
        }),
      ),
    } as unknown as AdminApiClient;
    render(<LeadershipView api={api} />);
    await screen.findByTestId("admin-leader-synthetic-ben");

    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Ana down" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Someone else changed this list at the same time.",
    );
    await waitFor(() => expect(listLeadershipProfiles).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getAllByTestId(/^admin-leader-/).map((row) => row.dataset.testid)).toEqual([
        "admin-leader-synthetic-ben",
        "admin-leader-synthetic-ana",
      ]),
    );
    // The conflict message is still up after the list reloaded.
    expect(screen.getByRole("alert").textContent).toContain(
      "Someone else changed this list at the same time.",
    );
  });

  it("History shows no reorder controls to view-only staff", async () => {
    const stop = (id: number, title: string) => ({
      id,
      year_label: String(1950 + id),
      era_slug: `synthetic-${id}`,
      stop_location: "Synthetic Hub",
      title,
      body: "Synthetic body.",
      media_id: null,
      media: null,
      photo_media_id: null,
      photo: null,
      facts: [],
      sort_order: id * 10,
      active: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    });
    const api = {
      listHistoryMilestones: vi.fn().mockResolvedValue({
        history_milestones: [stop(1, "Synthetic First Stop"), stop(2, "Synthetic Second Stop")],
      }),
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
    } as unknown as AdminApiClient;
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    render(
      <HistoryMilestonesView
        api={api}
        me={{ permissions: { "ambros.history": { view: EVERYWHERE, manage: none } } }}
      />,
    );
    await screen.findByText("Synthetic Second Stop");
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Drag to move/ })).toBeNull();
    expect(screen.queryByText(/Use the arrows/)).toBeNull();
  });

  it("Contact desks are reordered per island, sending that island with one request", async () => {
    const second = { ...DESK, id: 7, slug: "synthetic-desk-two", name: "Synthetic Second Desk" };
    const guam = {
      ...DESK,
      id: 9,
      slug: "synthetic-guam-desk",
      name: "Synthetic Guam Desk",
      branch_id: 1,
      branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    };
    const api = deskApi({
      listContactDesks: vi.fn().mockResolvedValue({
        contact_desks: [guam, DESK, second],
        branches: [
          { id: 1, slug: "guam-hq", name: "Synthetic Guam", phone: null },
          { id: 2, slug: "saipan-marpac", name: "Synthetic Saipan", phone: null },
        ],
        brand_categories: [],
        can_manage_all_branches: false,
      }),
      reorderContactDesks: vi
        .fn()
        .mockResolvedValue({ branch_id: 2, contact_desks: [second, DESK] }),
    });
    render(
      <ContactDesksView
        api={api}
        me={{
          permissions: { "ambros.contact_desks": { view: EVERYWHERE, manage: branchScope(2) } },
        }}
      />,
    );
    const saipan = await screen.findByTestId("desk-island-2");
    expect(within(saipan).getByRole("heading", { name: "Synthetic Saipan" })).toBeTruthy();
    // Guam is view-only for this person: no arrows there.
    expect(
      within(screen.getByTestId("desk-island-1")).queryByRole("button", { name: /^Move / }),
    ).toBeNull();

    fireEvent.click(within(saipan).getByRole("button", { name: "Move Synthetic Second Desk up" }));
    await waitFor(() => expect(api.reorderContactDesks).toHaveBeenCalledWith(2, [7, 5], [5, 7]));
    // The toast names the island, so two islands' messages can't be confused.
    await waitFor(() =>
      expect(screen.getByTestId("toast").textContent).toContain("Synthetic Saipan order saved."),
    );
    expect(api.reorderContactDesks).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        within(screen.getByTestId("desk-island-2"))
          .getAllByTestId(/^admin-desk-/)
          .map((row) => row.dataset.testid),
      ).toEqual(["admin-desk-synthetic-desk-two", "admin-desk-synthetic-desk"]),
    );
    // Islands keep their places.
    expect(screen.getAllByTestId(/^desk-island-/).map((section) => section.dataset.testid)).toEqual(
      ["desk-island-1", "desk-island-2"],
    );

    fireEvent.click(screen.getByRole("button", { name: /New desk/ }));
    expect(screen.getByTestId("contact-desk-form").textContent).not.toMatch(/Position/);
  });
});

const CONFLICT = new AdminApiError({
  status: 409,
  error: "conflict",
  code: "list_changed",
  message:
    "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
});

/** Resolves the first call at once and later calls after a real wait, like a reload over the network. */
function slowAfterFirst<T>(first: T, later: T) {
  return vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(later), 50)));
}

async function expectConflictShownAfterReload(reloadCalls: () => number) {
  await waitFor(() => expect(reloadCalls()).toBe(2));
  // Give the delayed reload time to land, then the message must still be up.
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(screen.getByRole("alert").textContent).toContain(
    "Someone else changed this list at the same time.",
  );
}

describe("list_changed on every reorderable screen keeps the message after the reload", () => {
  it("Contact desks", async () => {
    const second = { ...DESK, id: 7, slug: "synthetic-desk-two", name: "Synthetic Second Desk" };
    const listing = (desks: AdminContactDesk[]): AdminContactDesksResponse => ({
      contact_desks: desks,
      branches: [{ id: 2, slug: "saipan-marpac", name: "Synthetic Saipan", phone: null }],
      brand_categories: [],
      can_manage_all_branches: false,
    });
    const listContactDesks = slowAfterFirst(listing([DESK, second]), listing([second, DESK]));
    const api = deskApi({
      listContactDesks,
      reorderContactDesks: vi.fn().mockRejectedValue(CONFLICT),
    });
    render(<ContactDesksView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic Second Desk up" }));
    await expectConflictShownAfterReload(() => listContactDesks.mock.calls.length);
    expect(screen.getAllByTestId(/^admin-desk-/).map((row) => row.dataset.testid)).toEqual([
      "admin-desk-synthetic-desk-two",
      "admin-desk-synthetic-desk",
    ]);
  });

  it("History", async () => {
    const stop = (id: number, title: string) => ({
      id,
      year_label: String(1950 + id),
      era_slug: `synthetic-${id}`,
      stop_location: "Synthetic Hub",
      title,
      body: "Synthetic body.",
      media_id: null,
      media: null,
      photo_media_id: null,
      photo: null,
      facts: [],
      sort_order: id * 10,
      active: true,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
    });
    const a = stop(1, "Synthetic First Stop");
    const b = { ...stop(2, "Synthetic Second Stop"), sort_order: 5 };
    const listHistoryMilestones = slowAfterFirst(
      { history_milestones: [a, stop(2, "Synthetic Second Stop")] },
      { history_milestones: [b, a] },
    );
    const api = {
      listHistoryMilestones,
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
      reorderHistoryMilestones: vi.fn().mockRejectedValue(CONFLICT),
    } as unknown as AdminApiClient;
    render(<HistoryMilestonesView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic First Stop down" }));
    await expectConflictShownAfterReload(() => listHistoryMilestones.mock.calls.length);
    expect(screen.getAllByTestId(/^milestone-row-/).map((row) => row.dataset.testid)).toEqual([
      "milestone-row-2",
      "milestone-row-1",
    ]);
  });

  it("Community initiatives", async () => {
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
    const a = initiative(1, "Synthetic First");
    const b = initiative(2, "Synthetic Second");
    const listCommunityInitiatives = slowAfterFirst(
      { community_initiatives: [a, b] },
      { community_initiatives: [b, a] },
    );
    const api = {
      listCommunityInitiatives,
      listCuratedEvents: vi.fn().mockResolvedValue({ curated_events: [], branches: [] }),
      reorderCommunityInitiatives: vi.fn().mockRejectedValue(CONFLICT),
    } as unknown as AdminApiClient;
    render(<CommunityEventsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Synthetic First down" }));
    await expectConflictShownAfterReload(() => listCommunityInitiatives.mock.calls.length);
    expect(screen.getAllByTestId(/^initiative-row-/).map((row) => row.dataset.testid)).toEqual([
      "initiative-row-2",
      "initiative-row-1",
    ]);
  });
});

describe("Edit buttons say whose they are", () => {
  it("Leadership and Contact desks name the person or desk", async () => {
    const api = {
      listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: LEADERS }),
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
    } as unknown as AdminApiClient;
    render(<LeadershipView api={api} />);
    expect(await screen.findByRole("button", { name: "Edit Synthetic Ana" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit Synthetic Ben" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();

    render(<ContactDesksView api={deskApi()} />);
    expect(await screen.findByRole("button", { name: "Edit Synthetic Saipan Desk" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("view-only access to desks and leadership", () => {
  const none = { all: false, branch_ids: [], pickup_store_ids: [] };

  it("shows desks outside the manage scope as view only, with no New desk", async () => {
    const api = deskApi();
    render(
      <ContactDesksView
        api={api}
        me={{
          permissions: { "ambros.contact_desks": { view: EVERYWHERE, manage: branchScope(9) } },
        }}
      />,
    );
    expect(await screen.findByTestId("desk-view-only-5")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New desk/ })).toBeNull();
    expect(screen.queryByRole("button", { name: `Delete ${DESK.name}` })).toBeNull();
  });

  it("keeps desk editing for a manager of that branch", async () => {
    const api = deskApi();
    render(
      <ContactDesksView
        api={api}
        me={{
          permissions: { "ambros.contact_desks": { view: branchScope(2), manage: branchScope(2) } },
        }}
      />,
    );
    expect(await screen.findByRole("button", { name: `Delete ${DESK.name}` })).toBeTruthy();
    expect(screen.getByRole("button", { name: /New desk/ })).toBeTruthy();
  });

  it("hides Add, Edit and Remove for leadership viewers", async () => {
    const api = {
      listLeadershipProfiles: vi.fn().mockResolvedValue({
        leadership_profiles: [
          {
            id: 1,
            slug: "synthetic-leader",
            name: "Synthetic Leader",
            title: "General Manager",
            generation_label: null,
            photo_media_id: null,
            photo: null,
            position: 10,
            active: true,
            created_at: "2026-12-09T00:00:00Z",
            updated_at: "2026-12-09T00:00:00Z",
          },
        ],
      }),
      listMediaAssets: vi.fn().mockResolvedValue({ media_assets: [] }),
    } as unknown as AdminApiClient;
    render(
      <LeadershipView
        api={api}
        me={{ permissions: { "ambros.leadership": { view: EVERYWHERE, manage: none } } }}
      />,
    );
    await screen.findByTestId("admin-leader-synthetic-leader");
    expect(screen.queryByRole("button", { name: /Add a leader/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Synthetic Leader" })).toBeNull();
  });
});
