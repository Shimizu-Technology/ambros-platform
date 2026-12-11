// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminAnnouncement,
  AdminBranch,
  AdminMeResponse,
  PhotoPickerQuery,
} from "../types/admin";
import { BranchesAnnouncementsView } from "./BranchesAnnouncementsView";
import { EVERYWHERE, branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";
import { fakeGetPhotoPicker, pickerOption, pickerResponse } from "../test/photoPicker";
import { scrollLockCount, unlockScroll } from "../ui";

const GUAM_BRANCH: AdminBranch = {
  id: 1,
  slug: "guam-hq",
  name: "Guam Headquarters",
  territory_code: "GU",
  timezone: "Pacific/Guam",
  address: "Harmon Industrial Park, Guam",
  map_url: null,
  phone: null,
  contact_email: null,
  hours_json: { warehouse: [], office: [] },
  external_consumer_url: null,
  external_consumer_label: null,
  crest_media_id: null,
  hero_media_id: null,
  description: null,
  sort_order: 1,
  active: true,
  service_markets: [],
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
};

function buildMe(permissions: AdminMeResponse["permissions"]): AdminMeResponse {
  return {
    staff_user: {
      id: 9,
      clerk_user_id: "user_branch_editor",
      email: "branch-editor@example.test",
      full_name: "Synthetic Branch Editor",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: false,
      mfa_verified_at: null,
      deactivated_at: null,
      roles: [fixtureAssignment("island-manager", { id: 9, branch_id: 1 })],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: false,
    mfa_verified: false,
    permissions,
    permitted_sections: ["dashboard", "branches"],
  };
}

function buildMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  return {
    listBranches: vi
      .fn()
      .mockResolvedValue({ branches: [GUAM_BRANCH], can_manage_all_branches: false }),
    listAnnouncements: vi.fn().mockResolvedValue({ announcements: [], can_manage_global: false }),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  while (scrollLockCount() > 0) unlockScroll();
});

describe("BranchesAnnouncementsView announcements permission", () => {
  it("never loads or shows announcements without ambros.announcements: view", async () => {
    const api = buildMockApi();
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(permissionMap({ "ambros.branches": branchScope(1) }))}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Branch Display Name")).toBeTruthy();
    });
    expect(api.listAnnouncements).not.toHaveBeenCalled();
    expect(screen.queryByTestId("announcements-manager-section")).toBeNull();
  });

  it("keeps the Branches editor working when the announcements request is refused", async () => {
    const api = buildMockApi({
      listAnnouncements: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "forbidden",
          code: "permission_required",
          message: "You don't have access to announcements.",
        }),
      ),
    });
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(
          permissionMap({
            "ambros.branches": branchScope(1),
            "ambros.announcements": branchScope(1),
          }),
        )}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Branch Display Name")).toBeTruthy();
    });
    expect(screen.getByTestId("announcements-load-error").textContent).toContain(
      "You don't have access to announcements.",
    );
    // With the announcements list unavailable, the form isn't offered at all, so it can never
    // fall back to a branch the person can only view.
    expect(screen.queryByRole("button", { name: /Publish Announcement/ })).toBeNull();
  });

  it("offers no announcement form after a failed load, even with mixed announcement scopes", async () => {
    const api = buildMockApi({
      listBranches: vi.fn().mockResolvedValue({
        branches: [GUAM_BRANCH, { ...GUAM_BRANCH, id: 2, slug: "saipan", name: "Saipan Branch" }],
        can_manage_all_branches: false,
      }),
      listAnnouncements: vi.fn().mockRejectedValue(new Error("offline")),
    });
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe({
          "ambros.branches": { view: EVERYWHERE, manage: branchScope(1) },
          "ambros.announcements": { view: EVERYWHERE, manage: branchScope(2) },
        })}
      />,
    );

    await screen.findByTestId("announcements-load-error");
    expect(screen.getByLabelText("Branch Display Name")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Publish Announcement/ })).toBeNull();
    expect(screen.queryByTestId("locked-announcement-scope")).toBeNull();
  });

  it("shows announcements read-only and the branch editor disabled to someone who can only view", async () => {
    const api = buildMockApi({
      listAnnouncements: vi.fn().mockResolvedValue({
        announcements: [announcement(301, 1)],
        branches: [branchRef(1)],
        manageable_branches: [],
        can_manage_global: false,
      }),
    });
    const viewOnly = {
      view: EVERYWHERE,
      manage: { all: false, branch_ids: [], pickup_store_ids: [] },
    };
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe({ "ambros.branches": viewOnly, "ambros.announcements": viewOnly })}
      />,
    );

    await screen.findByText("Guam closure");
    expect(screen.queryByRole("button", { name: /Publish Announcement/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    expect((screen.getByTestId("branch-editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
  });

  it("writes to the branch the person manages, not the first branch they can see", async () => {
    const createAnnouncement = vi.fn().mockResolvedValue({ announcement: announcement(400, 2) });
    const updateAnnouncement = vi.fn().mockResolvedValue({ announcement: announcement(302, 2) });
    const api = buildMockApi({
      listBranches: vi.fn().mockResolvedValue({
        branches: [GUAM_BRANCH, { ...GUAM_BRANCH, id: 2, slug: "saipan", name: "Saipan Branch" }],
        can_manage_all_branches: false,
      }),
      listAnnouncements: vi.fn().mockResolvedValue({
        announcements: [announcement(301, 1), announcement(302, 2)],
        branches: [branchRef(1), branchRef(2)],
        manageable_branches: [branchRef(2)],
        can_manage_global: false,
      }),
      createAnnouncement,
      updateAnnouncement,
    } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe({
          "ambros.branches": { view: EVERYWHERE, manage: branchScope(2) },
          "ambros.announcements": { view: EVERYWHERE, manage: branchScope(2) },
        })}
      />,
    );

    await screen.findByTestId("announcement-row-301");
    expect(
      within(screen.getByTestId("announcement-row-301")).queryByRole("button", { name: "Edit" }),
    ).toBeNull();
    expect(screen.getByTestId("locked-announcement-scope").textContent).toContain("Saipan Branch");

    fireEvent.change(screen.getByLabelText("Announcement Title"), {
      target: { value: "Saipan update" },
    });
    fireEvent.change(screen.getByLabelText("Announcement Message"), {
      target: { value: "Closing early." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Publish Announcement/ }));
    await waitFor(() => {
      expect(createAnnouncement).toHaveBeenCalledWith(expect.objectContaining({ branch_id: 2 }));
    });

    fireEvent.click(
      within(screen.getByTestId("announcement-row-302")).getByRole("button", { name: "Edit" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Update Announcement/ }));
    await waitFor(() => {
      expect(updateAnnouncement).toHaveBeenCalledWith(
        302,
        expect.objectContaining({ branch_id: 2 }),
      );
    });
  });
});

function branchRef(id: number) {
  return {
    id,
    slug: id === 1 ? "guam-hq" : "saipan",
    name: id === 1 ? "Guam Headquarters" : "Saipan Branch",
    territory_code: id === 1 ? "GU" : "MP",
    timezone: "Pacific/Guam",
  };
}

function announcement(id: number, branchId: number): AdminAnnouncement {
  return {
    id,
    title: branchId === 1 ? "Guam closure" : `Saipan notice ${id}`,
    body: "Synthetic announcement.",
    cta_label: null,
    cta_url: null,
    branch_id: branchId,
    branch_slug: branchId === 1 ? "guam-hq" : "saipan",
    branch_name: branchId === 1 ? "Guam Headquarters" : "Saipan Branch",
    timezone: "Pacific/Guam",
    starts_at: "2026-12-10T00:00:00Z",
    ends_at: null,
    active: true,
    status: "live",
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
}

describe("Island photos (slice M3)", () => {
  it("asks for the island hero and crest slots for this island and saves both", async () => {
    const getPhotoPicker = fakeGetPhotoPicker([], {
      island_hero: [pickerOption(31, { alt_text: "Synthetic harbor wide" })],
      island_crest: [pickerOption(32, { alt_text: "Synthetic crest" })],
    });
    const updateBranch = vi.fn(async () => ({ branch: { ...GUAM_BRANCH, hero_media_id: 31 } }));
    const api = buildMockApi({ getPhotoPicker, updateBranch } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(permissionMap({ "ambros.branches": branchScope(1) }))}
      />,
    );
    const choose = async (testId: string, alt: string) => {
      fireEvent.click(
        within(await screen.findByTestId(testId)).getByRole("button", { name: /Choose photo/ }),
      );
      const dialog = await screen.findByTestId("photo-picker-dialog");
      const grid = await within(dialog).findByTestId("photo-picker-grid");
      fireEvent.click(within(grid).getByRole("button", { name: new RegExp(alt) }));
      await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    };

    await choose("island-hero", "Synthetic harbor wide");
    expect(getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "island_hero", branchId: 1 }),
    );
    await choose("island-crest", "Synthetic crest");
    expect(getPhotoPicker).toHaveBeenLastCalledWith(
      expect.objectContaining({ slot: "island_crest", branchId: 1 }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Branch Profile/ }));
    await waitFor(() =>
      expect(updateBranch).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ hero_media_id: 31, crest_media_id: 32 }),
      ),
    );
  });
});

// Slice W2: the Guam address is also the website's, and it has several lines.
describe("Island address (W2)", () => {
  it("keeps the lines of a multi-line address and says where the Guam address shows", async () => {
    const updateBranch = vi.fn(async () => ({ branch: GUAM_BRANCH }));
    const api = buildMockApi({ updateBranch } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(permissionMap({ "ambros.branches": branchScope(1) }))}
      />,
    );
    const address = (await screen.findByLabelText("Street Address")) as HTMLTextAreaElement;
    expect(address.tagName).toBe("TEXTAREA");
    expect(
      screen.getByText(/also show on the homepage and at the bottom of every page/),
    ).toBeTruthy();

    fireEvent.change(address, {
      target: { value: "Harmon Industrial Park\nSample Drive\nTamuning, Guam 96913" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Branch Profile/ }));
    await waitFor(() =>
      expect(updateBranch).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          address: "Harmon Industrial Park\nSample Drive\nTamuning, Guam 96913",
        }),
      ),
    );
  });

  it("has no website note on another island", async () => {
    const api = buildMockApi({
      listBranches: vi.fn().mockResolvedValue({
        branches: [{ ...GUAM_BRANCH, slug: "saipan-marpac", name: "Saipan Branch" }],
        can_manage_all_branches: false,
      }),
    } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(permissionMap({ "ambros.branches": branchScope(1) }))}
      />,
    );
    await screen.findByLabelText("Street Address");
    expect(screen.queryByText(/also show on the homepage/)).toBeNull();
  });
});

describe("Island photos: review fixes (#80)", () => {
  const SAIPAN: AdminBranch = {
    ...GUAM_BRANCH,
    id: 2,
    slug: "saipan",
    name: "Saipan Branch",
    hero_media_id: 41,
    hero_media: {
      id: 41,
      object_key: "media/2026/synthetic-41.webp",
      url: "https://media.example.test/41.webp",
      alt_text: "Synthetic flagged pier",
      license_status: "licensed",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      serveable_in_current_mode: true,
    },
  };

  it("keeps the next island's saved photo when switching islands, even one that no longer fits", async () => {
    const getPhotoPicker = vi.fn(async (query: PhotoPickerQuery) =>
      pickerResponse(
        query.slot === "island_hero" && query.branchId === 2
          ? [
              pickerOption(41, {
                alt_text: "Synthetic flagged pier",
                eligible: false,
                reasons: ["It may show someone under 21."],
              }),
            ]
          : [],
        query.slot,
      ),
    );
    const updateBranch = vi.fn(async () => ({ branch: SAIPAN }));
    const api = buildMockApi({
      listBranches: vi
        .fn()
        .mockResolvedValue({ branches: [GUAM_BRANCH, SAIPAN], can_manage_all_branches: true }),
      getPhotoPicker,
      updateBranch,
    } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe(permissionMap({ "ambros.branches": EVERYWHERE }))}
      />,
    );
    await screen.findByTestId("island-hero");
    fireEvent.click(await screen.findByRole("tab", { name: /Saipan Branch/ }));
    expect(await screen.findByTestId("island-hero-warning")).toBeTruthy();
    expect(screen.queryByTestId("island-hero-cleared")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Save Branch Profile/ }));
    await waitFor(() =>
      expect(updateBranch).toHaveBeenCalledWith(2, expect.objectContaining({ hero_media_id: 41 })),
    );
  });

  it("shows view-only staff the saved island photo without asking the picker", async () => {
    const getPhotoPicker = vi.fn();
    const api = buildMockApi({
      listBranches: vi
        .fn()
        .mockResolvedValue({ branches: [SAIPAN], can_manage_all_branches: false }),
      getPhotoPicker,
    } as Partial<AdminApiClient>);
    render(
      <BranchesAnnouncementsView
        api={api}
        me={buildMe({
          "ambros.branches": {
            view: EVERYWHERE,
            manage: { all: false, branch_ids: [], pickup_store_ids: [] },
          },
        })}
      />,
    );
    const hero = await screen.findByTestId("island-hero");
    expect(within(hero).getByTestId("island-hero-current").textContent).toBe(
      "Synthetic flagged pier",
    );
    expect(within(hero).queryByRole("button", { name: /Choose photo|Change photo/ })).toBeNull();
    expect(getPhotoPicker).not.toHaveBeenCalled();
  });
});
