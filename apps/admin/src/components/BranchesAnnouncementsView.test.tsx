// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminBranch, AdminMeResponse } from "../types/admin";
import { BranchesAnnouncementsView } from "./BranchesAnnouncementsView";
import { branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";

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
  });
});
